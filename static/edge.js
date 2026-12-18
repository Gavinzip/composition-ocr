// Cloud workbench. Keep PDF pages and source coordinates in the tab until consent.
window.EdgeScan=(()=>{
  const assets=()=>JSON.parse(document.getElementById('startup-data').textContent).grid;
  const hex=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
  const url=blob=>new Promise((resolve,reject)=>{
    const f=new FileReader();f.onload=()=>resolve(f.result);f.onerror=()=>reject(f.error);f.readAsDataURL(blob);
  });
  const samples=new WeakMap();
  let module;
  function reason(group,message){
    if(group.switchReason)return;
    group.switchReason=message;
    const notice=document.createElement('small');
    notice.textContent=message+'，已改用雲端定位。尚未送交 AI。';
    group.tile.append(notice);
  }
  async function locate(bitmap,wasm,points,signal){
    const worker=new Worker(assets()['locate.mjs'],{type:'module'});
    let timer,abort;
    try{
      return await new Promise((resolve,reject)=>{
        abort=()=>reject(Error('已取消'));
        signal.addEventListener('abort',abort,{once:true});
        timer=setTimeout(()=>reject(Error('定位逾時')),12000);
        worker.onerror=()=>reject(Error('裝置無法執行背景定位'));
        worker.onmessage=e=>resolve(e.data);
        worker.postMessage({bitmap,wasm,points},[bitmap]);
      });
    }finally{worker.terminate();clearTimeout(timer);signal.removeEventListener('abort',abort)}
  }
  async function split(group,limit){
    const {file,controller:{signal}}=group;
    let loading;
    try{
      if(!window.OffscreenCanvas||!window.WebAssembly||!window.createImageBitmap||!window.Worker)
        throw Error('瀏覽器不支援本機定位');
      if(/\.tiff?$/i.test(file.name))throw Error('TIFF 需由雲端拆頁');
      const pdf=/\.pdf$/i.test(file.name),paths=assets();
      module??=WebAssembly.compileStreaming(fetch(paths['grid.wasm'])).catch(e=>{module=null;throw e});
      const wasm=await module;
      let doc,known,points;
      if(pdf){
        const data=await file.arrayBuffer();
        const digest=await hex(data);
        known=startupData.catalog?.files.find(item=>item.sha256===digest);
        points=samples.get(file);
        const lib=await import(paths['pdf.min.mjs']);
        lib.GlobalWorkerOptions.workerSrc=paths['pdf.worker.min.mjs'];
        loading=lib.getDocument({data,isEvalSupported:false,useWasm:false,maxImageSize:24000000,stopAtErrors:true});
        doc=await loading.promise;
      }
      const count=doc?.numPages||1;
      if(count>limit)return {overflow:true};
      const pages=Array(count);
      let next=0,bytes=0;
      async function lane(){
        while(next<count){
          signal.throwIfAborted();
          const i=next++,source={filename:file.name,page:i+1,total_pages:count};
          let bitmap,raster=file;
          if(doc){
            const page=await doc.getPage(i+1);
            const unit=page.getViewport({scale:1});
            const viewport=page.getViewport({scale:Math.min(200/72,3508/Math.max(unit.width,unit.height))});
            const canvas=document.createElement('canvas');
            canvas.width=Math.round(viewport.width);canvas.height=Math.round(viewport.height);
            await page.render({canvas,viewport}).promise;
            bitmap=await createImageBitmap(canvas);
            const blob=await new Promise(ok=>canvas.toBlob(ok,'image/jpeg',.92));
            raster=new File([blob],'page-'+(i+1)+'.jpg',{type:'image/jpeg'});
            page.cleanup();canvas.width=canvas.height=0;
          }else bitmap=await createImageBitmap(file);
          bytes+=raster.size;
          if(bytes>60*1024*1024||bitmap.width*bitmap.height>12500000){bitmap.close();throw Error('影像超過裝置處理範圍')}
          const p=pages[i]={file:raster,source};
          if(known?.blank.includes(i+1)){bitmap.close();p.empty=true;continue}
          const result=await locate(bitmap,wasm,known&&points?.[i],signal);
          if(result.error){reason(group,result.error);continue}
          const {ink,total,body,polygons,preview}=result;
          p.scope={edge:{body,polygons},image:await url(preview),ink_count:total,ink_rows:ink,columns:20,rows:20,
            template_id:'composition_400',reader:Luna.selectedReader(),level:Grades.preferred(),created:performance.now()};
        }
      }
      const lanes=await Promise.allSettled(Array.from({length:Math.min(count,navigator.hardwareConcurrency>=4?2:1)},lane));
      const failure=lanes.find(l=>l.status==='rejected');
      if(failure)throw failure.reason;
      OriginalFile.bind(file,pages);
      return {pages};
    }catch(e){
      signal.throwIfAborted();
      reason(group,/^(瀏覽器|TIFF|影像|裝置|定位)/.test(e.message)?e.message:'瀏覽器無法解析此檔案');
      return {};
    }finally{await loading?.destroy().catch(()=>{})}
  }
  async function read(page,options,reader,post){
    const {scope}=page,{body,polygons}=scope.edge;
    const payload=JSON.stringify({body:await url(body),ink:scope.ink_rows,options,reader});
    const headers={'Content-Type':'application/json'};
    const digest=await hex(new TextEncoder().encode(payload));
    const {ticket}=await post('grid-ticket',JSON.stringify({digest}),headers,AbortSignal.timeout(30000));
    const data=await post('grid-read',payload,{...headers,'X-Luna-Ticket':ticket,'X-Luna-Consent':'read-image-paid'},AbortSignal.timeout(210000));
    for(const cell of data.cells)cell.original_polygon=polygons[cell.column*20+cell.row];
    data.corners=[polygons[0][0],polygons[380][1],polygons[399][2],polygons[19][3]];
    data.original=await url(page.file);data.normalized=scope.image;
    return data;
  }
  return {split,read,samples};
})();
