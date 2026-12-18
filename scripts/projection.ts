// RGBA input starts at 64 KiB. Slopes in thousandths. Count extended dark
// strokes on each axis, allowing for the small rotations in flatbed scans.
export function project(w:i32,h:i32,vertical:bool,s:i32,base:i32):i32 {
  let n=vertical?w:h, len=vertical?h:w, score=0;
  memory.fill(base,0,n*4);
  for(let i=0;i<len;i+=3){
    let drift=((i-len/2)*s)/1000;
    for(let j=0;j<n;j++){
      let k=j-drift;
      if(k<0||k>=n)continue;
      let a=65536+4*(vertical?j+i*w:i+j*w);
      if(load<u8>(a+1)<155){
        let p=base+4*k;
        store<i32>(p,load<i32>(p)+1);
      }
    }
  }
  for(let j=0;j<n;j++){
    let v=load<i32>(base+4*j);
    if(v>len/10)score+=v*v;
  }
  return score;
}
// Drop only the two-pixel perimeter, as in the server's 60px crop_cell.
export function clean():void {
  for(let y=0;y<1200;y++)for(let x=0;x<1200;x++){
    let a=65536+4*(y*1200+x);
    if(x%60<2||x%60>=58||y%60<2||y%60>=58)store<u32>(a,0xffffffff);
  }
}
