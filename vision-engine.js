// Local computer vision. Reference masks were extracted from the user's intact IE sample.
import {TEMPLATE} from './vision-template.js';
const {width:W,height:H,blocks}=TEMPLATE;
const clamp=(x,a=0,b=1)=>Math.max(a,Math.min(b,x));
const lum=(r,g,b)=>.2126*r+.7152*g+.0722*b;
// The four points describe the outer frame, clockwise, beginning at the readable IE top-left.
export function rectify(image, q) {
  const [a,b,c,d]=q, dx=b.x-c.x,dy=b.y-c.y, ex=d.x-c.x,ey=d.y-c.y;
  const sx=a.x-b.x+c.x-d.x,sy=a.y-b.y+c.y-d.y,det=dx*ey-ex*dy;
  if(Math.abs(det)<1e-6) throw Error('Invalid corners');
  const g=(sx*ey-ex*sy)/det,h=(dx*sy-sx*dy)/det;
  const ax=b.x-a.x+g*b.x,ay=b.y-a.y+g*b.y,bx=d.x-a.x+h*d.x,by=d.y-a.y+h*d.y;
  const data=new Uint8ClampedArray(W*H*4), sw=image.width,sh=image.height,src=image.data;
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    const u=x/(W-1),v=y/(H-1),z=g*u+h*v+1,xx=(ax*u+bx*v+a.x)/z,yy=(ay*u+by*v+a.y)/z;
    if(!Number.isFinite(xx)||!Number.isFinite(yy)||xx<-.5||yy<-.5||xx>sw-.5||yy>sh-.5)throw Error('Frame outside image');
    const X=clamp(xx,0,sw-1),Y=clamp(yy,0,sh-1),i=Math.floor(X),j=Math.floor(Y),fx=X-i,fy=Y-j;
    const p=(j*sw+i)*4,p2=(j*sw+Math.min(i+1,sw-1))*4,p3=(Math.min(j+1,sh-1)*sw+i)*4,p4=(Math.min(j+1,sh-1)*sw+Math.min(i+1,sw-1))*4,t=(y*W+x)*4;
    for(let k=0;k<3;k++)data[t+k]=(src[p+k]*(1-fx)+src[p2+k]*fx)*(1-fy)+(src[p3+k]*(1-fx)+src[p4+k]*fx)*fy;
    data[t+3]=255;
  }
  return {width:W,height:H,data};
}
// Geometry determines the station; ink is a background-relative contrast, not a named hue.
// Each region estimates its own ink strength from the strongest 7% of template pixels.
// A minimum contrast floor prevents a nearly blank plate from being normalized into a perfect mark.
export function pigments(im){
  const data=im.data, hist=[new Uint32Array(256),new Uint32Array(256),new Uint32Array(256)];let n=0;
  for(let y=24;y<H-24;y+=2)for(let x=24;x<W-24;x+=2){let i=(y*W+x)*4;for(let k=0;k<3;k++)hist[k][data[i+k]]++;n++;}
  const quantile=(h,count,q)=>{let sum=0;for(let i=0;i<256;i++){sum+=h[i];if(sum>=count*q)return i;}return 255;};
  const white=hist.map(h=>quantile(h,n,.70));const bg=lum(...white),contrast=new Float32Array(W*H);
  for(let i=0;i<W*H;i++)contrast[i]=Math.max(0,white[0]-data[i*4],white[1]-data[i*4+1],white[2]-data[i*4+2]);
  const scales=blocks.map(station=>{const h=new Uint32Array(256);let count=0;for(const [x,y,ref,ids] of station)for(const id of ids){h[Math.round(contrast[(y+(id>>3))*W+x+id%8])]++;count++;}return Math.max(55,quantile(h,count,.93));});
  const maps=scales.map(scale=>Float32Array.from(contrast,v=>clamp((v-12)/(scale-12))));
  return {maps,bg,scales};
}
function measure(map, station, dx=0,dy=0, details=false){
  let weightedShape=0, pixels=0,observed=0,expected=0;const defects=[];
  for(const [x,y,ref,ids] of blocks[station]){
    let value=0;
    for(const id of ids){const px=x+id%8+dx,py=y+(id>>3)+dy;if(px>=0&&px<W&&py>=0&&py<H)value+=map[py*W+px];}
    const r=value/Math.max(ref,.01);
    weightedShape+=ids.length*clamp(r/.20);pixels+=ids.length;observed+=Math.min(value,ref);expected+=ref;
    if(details&&r<.72)defects.push({x:x+dx,y:y+dy,strength:clamp(r),station:station+1});
  }
  const shape=weightedShape/pixels,ink=observed/expected;
  return {shape,ink,raw:(shape+ink)/2,defects,dx,dy};
}
function bestInner(map, details){
  // Small translation compensates for minor alignment / print-position changes; does not warp missing strokes into place.
  let best=null;
  for(let dy=-10;dy<=10;dy+=2)for(let dx=-12;dx<=12;dx+=2){const r=measure(map,1,dx,dy);const merit=r.raw-.0005*(Math.abs(dx)+Math.abs(dy));if(!best||merit>best.merit)best={...r,merit};}
  return details?measure(map,1,best.dx,best.dy,true):best;
}
export function measureFrame(im,details=false){
  const {maps,bg,scales}=pigments(im);return {bg,scales,stations:[measure(maps[0],0,0,0,details),bestInner(maps[1],details)]};
}
// Filled after calibration using the two reference photos, see CALIBRATION.md.
const CAL={good:[.9935293308655034,.9887774146095448],mid:.7368};
function score(raw,k){const r=clamp(raw/CAL.good[k]);const m=CAL.mid;return Math.round(clamp(r<=m?50*r/m:50+50*(r-m)/(1-m),1,100));}
export function scoreFrame(im){const m=measureFrame(im,true);return {...m,stations:m.stations.map((s,k)=>({...s,score:score(s.raw,k)}))};}
const cross=(o,a,b)=>(a.x-o.x)*(b.y-o.y)-(a.y-o.y)*(b.x-o.x);
function hull(points){const p=points.sort((a,b)=>a.x-b.x||a.y-b.y),lo=[],hi=[];for(const v of p){while(lo.length>=2&&cross(lo.at(-2),lo.at(-1),v)<=0)lo.pop();lo.push(v);}for(let i=p.length-1;i>=0;i--){const v=p[i];while(hi.length>=2&&cross(hi.at(-2),hi.at(-1),v)<=0)hi.pop();hi.push(v);}return lo.slice(0,-1).concat(hi.slice(0,-1));}
function minRect(points){const h=hull(points);let best=null;for(let k=0;k<h.length;k++){const a=h[k],b=h[(k+1)%h.length],len=Math.hypot(b.x-a.x,b.y-a.y);if(!len)continue;const ux=(b.x-a.x)/len,uy=(b.y-a.y)/len,vx=-uy,vy=ux;let l=Infinity,r=-Infinity,t=Infinity,d=-Infinity;for(const p of h){const u=p.x*ux+p.y*uy,v=p.x*vx+p.y*vy;l=Math.min(l,u);r=Math.max(r,u);t=Math.min(t,v);d=Math.max(d,v);}const area=(r-l)*(d-t);if(!best||area<best.area){const point=(u,v)=>({x:u*ux+v*vx,y:u*uy+v*vy});let q=[point(l,t),point(r,t),point(r,d),point(l,d)];if(r-l<d-t)q=[q[1],q[2],q[3],q[0]];best={area,ratio:Math.max(r-l,d-t)/Math.max(1,Math.min(r-l,d-t)),q};}}return best;}
function candidates(image,threshold=137){
  const {width:w,height:h,data}=image,N=w*h,mask=new Uint8Array(N),integral=new Int32Array((w+1)*(h+1)),stride=w+1;
  for(let y=0;y<h;y++){let row=0;for(let x=0;x<w;x++){const i=y*w+x,r=data[i*4],g=data[i*4+1],b=data[i*4+2],v=Math.min(r,g,b)<threshold?1:0;mask[i]=v;row+=v;integral[(y+1)*stride+x+1]=integral[y*stride+x+1]+row;}}
  const found=[];
  for(const rad of [2,5]){
    const seen=new Uint8Array(N);for(let y=0;y<h;y++){const t=Math.max(0,y-rad),d=Math.min(h,y+rad+1);for(let x=0;x<w;x++){const l=Math.max(0,x-rad),r=Math.min(w,x+rad+1);if(integral[d*stride+r]-integral[d*stride+l]-integral[t*stride+r]+integral[t*stride+l]>0)seen[y*w+x]=1;}}
    const queue=new Int32Array(N);
    for(let start=0;start<N;start++)if(seen[start]===1){let front=0,end=1;queue[0]=start;seen[start]=2;let cnt=0,minx=w,maxx=0,miny=h,maxy=0;const edgeL=new Int32Array(h).fill(w),edgeR=new Int32Array(h).fill(-1);
      while(front<end){const i=queue[front++],x=i%w,y=(i/w)|0;if(mask[i]){cnt++;minx=Math.min(minx,x);maxx=Math.max(maxx,x);miny=Math.min(miny,y);maxy=Math.max(maxy,y);edgeL[y]=Math.min(edgeL[y],x);edgeR[y]=Math.max(edgeR[y],x);}
        if(x&&seen[i-1]===1){seen[i-1]=2;queue[end++]=i-1;}if(x+1<w&&seen[i+1]===1){seen[i+1]=2;queue[end++]=i+1;}if(y&&seen[i-w]===1){seen[i-w]=2;queue[end++]=i-w;}if(y+1<h&&seen[i+w]===1){seen[i+w]=2;queue[end++]=i+w;}}
      if(cnt<N*.002||maxx-minx<50||maxy-miny<50||minx<2||miny<2||maxx>w-3||maxy>h-3)continue;
      const points=[];for(let y=miny;y<=maxy;y++)if(edgeR[y]>=0){points.push({x:edgeL[y],y});if(edgeR[y]!==edgeL[y])points.push({x:edgeR[y],y});}
      const rect=minRect(points);if(rect&&rect.ratio>1.8&&rect.ratio<3.7&&rect.area>N*.025&&rect.area<N*.8&&cnt/rect.area>.015&&cnt/rect.area<.5)found.push({...rect,fill:cnt/rect.area});
    }
  }
  return found.sort((a,b)=>b.area-a.area).slice(0,10);
}
export function orderCorners(points){
  if(points.length!==4)throw Error('Four corners required');const cx=points.reduce((s,p)=>s+p.x,0)/4,cy=points.reduce((s,p)=>s+p.y,0)/4;
  let q=points.slice().sort((a,b)=>Math.atan2(a.y-cy,a.x-cx)-Math.atan2(b.y-cy,b.x-cx));
  if(q.some((p,i)=>cross(p,q[(i+1)%4],q[(i+2)%4])<=0))throw Error('Invalid quadrilateral');
  const len=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);const u=len(q[0],q[1])+len(q[2],q[3]),v=len(q[1],q[2])+len(q[3],q[0]);
  if(Math.min(u,v)<60||Math.max(u,v)/Math.min(u,v)<1.45||Math.max(u,v)/Math.min(u,v)>4.5)throw Error('Invalid frame proportions');
  if(u<v)q=[q[1],q[2],q[3],q[0]];return q;
}
function chooseOrientation(image,q){let best=null;for(const p of [q,[q[2],q[3],q[0],q[1]]]){let im;try{im=rectify(image,p);}catch(e){continue;}
    const m=measureFrame(im),[s1,s2]=m.stations;const merit=.45*s1.raw+.55*s2.raw;if(!best||merit>best.merit)best={corners:p,frame:im,measurement:m,merit};}return best;}
export function inspect(image,manualCorners=null){
  let best=null;
  if(manualCorners)best=chooseOrientation(image,orderCorners(manualCorners));
  else {
    for(const threshold of [137,170,105,200]){
      for(const rect of candidates(image,threshold)){const r=chooseOrientation(image,rect.q);if(r&&(!best||r.merit>best.merit))best=r;}
      if(best&&best.merit>.985)break;
    }
  }
  if(!best)return {ok:false,reason:'frame'};
  const [s1,s2]=best.measurement.stations;
  // Automatic mode must find a plausible rectangle AND visible IE. If not, require manual alignment.
  if(!manualCorners&&(s1.shape<.55||s2.shape<.48||best.measurement.bg<85||best.merit<.40))return {ok:false,reason:'uncertain'};
  const result=scoreFrame(best.frame);return {ok:true,manual:!!manualCorners,corners:best.corners,frame:best.frame,...result};
}
