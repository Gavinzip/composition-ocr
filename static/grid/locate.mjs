function bands(api,w,h,vertical,base,threshold=.085){
  let best=-1,slope=0;
  for(let s=-24;s<=24;s+=2){
    const score=api.project(w,h,vertical,s,base);
    if(score>best){best=score;slope=s}
  }
  api.project(w,h,vertical,slope,base);
  const values=new Int32Array(api.memory.buffer,base,vertical?w:h),lines=[];
  for(let i=0;i<values.length;i++){
    if(values[i]<(vertical?h:w)*threshold)continue;
    const prev=lines.at(-1);
    if(!prev||i-prev.pos>6)lines.push({pos:i,v:values[i]});
    else if(values[i]>prev.v)Object.assign(prev,{pos:i,v:values[i]});
  }
  return {s:slope/1000,lines:lines.map(l=>l.pos)};
}
self.onmessage=async ({data:{bitmap,wasm,points}})=>{
  try{
    const {width:w,height:h}=bitmap,base=65536+w*h*4;
    const api=new WebAssembly.Instance(wasm,{}).exports;
    api.memory.grow(Math.ceil((Math.max(base,65536+1200*1200*4)+4*Math.max(w,h))/65536));
    const canvas=new OffscreenCanvas(w,h),ctx=canvas.getContext('2d',{willReadFrequently:true});
    ctx.fillStyle='white';ctx.fillRect(0,0,w,h);ctx.drawImage(bitmap,0,0);bitmap.close();
    const bytes=new Uint8ClampedArray(api.memory.buffer,65536);
    bytes.set(ctx.getImageData(0,0,w,h).data);
    let grid;
    if(points)grid=(c,r)=>points[c*20+r];
    else {
    const x=bands(api,w,h,true,base),y=bands(api,w,h,false,base);
    try{grid=locate(x,y,w,h,bytes)}
    catch{grid=locate(bands(api,w,h,true,base,.06),y,w,h,bytes)}
    }
    const sheet=new OffscreenCanvas(1200,1200),out=sheet.getContext('2d',{willReadFrequently:true});
    out.setTransform(1,0,0,1,0,0);
    const ink={},polygons=[];
    for(let c=0;c<20;c++)for(let r=0;r<20;r++){
      const poly=grid(c,r),[a,b,,d]=poly;
      polygons.push(poly);
      const m=new DOMMatrix([(b[0]-a[0])/60,(b[1]-a[1])/60,(d[0]-a[0])/60,(d[1]-a[1])/60,a[0],a[1]]).inverse();
      out.save();out.translate(c*60,r*60);out.beginPath();out.rect(0,0,60,60);out.clip();
      out.transform(m.a,m.b,m.c,m.d,m.e,m.f);out.drawImage(canvas,0,0);out.restore();
    }
    const raw=out.getImageData(0,0,1200,1200);
    bytes.set(raw.data);api.clean();raw.data.set(bytes.subarray(0,raw.data.length));
    let strong=0,total=0;
    for(let c=0;c<20;c++)for(let r=0;r<20;r++){
      let count=0;
      for(let i=5;i<55;i++)for(let j=5;j<55;j++)
        if(raw.data[4*((60*r+i)*1200+c*60+j)+1]<175)count++;
      if(count>=12){(ink['right'+String(20-c).padStart(2,'0')]??=[]).push(r+1);total++}
      if(count>=55)strong++;
    }
    if(strong<4)throw Error('正文筆跡稀少，需確認空白頁');
    const preview=await sheet.convertToBlob({type:'image/jpeg',quality:.88});
    out.putImageData(raw,0,0);
    const body=await sheet.convertToBlob({type:'image/jpeg',quality:.97});
    postMessage({body,preview,polygons,ink,total:total||0});
  }catch(e){postMessage({error:e.message})}
};
function locate(x,y,w,h,data){
  const fail=()=>{throw Error('格線不完整或稿紙傾斜')};
  function fit(lines,n,offset){
    if(lines.length<n-1)fail();
    const start=lines[0],step=(lines.at(-1)-start)/offset(n-1);
    return Array.from({length:n},(_,i)=>{
      const target=start+step*offset(i);
      const pos=lines.reduce((a,b)=>Math.abs(b-target)<Math.abs(a-target)?b:a);
      if(Math.abs(pos-target)>step*.19)fail();
      return pos;
    });
  }
  const rows=fit(y.lines,21,i=>i);
  if(x.lines.length>=39&&x.lines.at(-1)-x.lines.at(-2)<(rows[20]-rows[0])*.03)
    x.lines.push(Math.round(x.lines.at(-1)+(rows[20]-rows[0])*.045));
  const cols=fit(x.lines,40,i=>Math.floor(i/2)+(i%2)*.69);
  if(rows.length!==21||cols.length!==40)fail();
  const pitch=(rows[20]-rows[0])/20;
  if(pitch<26||rows.some((r,i)=>i&&Math.abs((r-rows[i-1])/pitch-1)>.13))fail();
  if(cols.some((v,i)=>i&&Math.abs((v-cols[i-1])/pitch-(i%2?.9:.4))>.18))fail();
  // Refine each intersection independently for bowed paper.
  function refine(a,b,vertical){
    let best=0,pos=a;
    for(let q=Math.round(a)-9;q<=Math.round(a)+9;q++){
      let v=0;
      for(let j=-23;j<=23;j++){
        const t=Math.round(b)+j;
        const index=vertical?t*w+q:q*w+t;
        if(data[index*4+1]<150)v++;
      }
      if(v>best){best=v;pos=q}
    }
    return best>=12?pos:a;
  }
  const points=cols.map(u=>rows.map(v=>{
    const a=u+x.s*(v-h/2),b=v+y.s*(u-w/2);
    return [refine(a,b,true),refine(b,a,false)];
  }));
  return (c,r)=>[points[c*2][r],points[c*2+1][r],points[c*2+1][r+1],points[c*2][r+1]];
}
