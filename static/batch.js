/* Process pages sequentially and keep successful results when one page fails. */
(function(root){
  async function run(items,work,progress=()=>{},shouldStop=()=>false){
    const result={completed:0,failed:0,remaining:items.length};
    for(let i=0;i<items.length;i++){
      if(shouldStop())break;
      progress(items[i],i+1,items.length);
      try{if(await work(items[i])===false)result.failed++;else result.completed++;}
      catch(error){result.failed++;}
      result.remaining--;
    }
    return result;
  }
  const api={run};
  if(typeof module!=='undefined')module.exports=api;else root.OCRBatch=api;
})(typeof window==='undefined'?globalThis:window);
