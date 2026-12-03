// V2.1: independent, hue-agnostic searches for the outer rectangle and IE.
// No frame is required to locate IE. Neither mark is anchored to a fixed plate position.
import { TEMPLATE } from './vision-template.js';
const clamp=(x,a=0,b=1)=>Math.max(a,Math.min(b,x));
const bounds=[{x:0,y:0,w:637,h:248},{x:168,y:33,w:368,h:182}];
// Centerlines of the original reference, in template coordinates. Negative samples
// describe clear space around strokes, not the position of one mark relative to the other.
const lines=[[[14,11,623,11],[14,236,623,236],[12,18,12,229],[626,18,626,229]],
 [[179,41,268,41],[219,44,219,202],[179,205,268,205],[389,43,521,43],[388,48,388,200],[388,122,496,122],[389,205,522,205]]];
function makeSamples(k){
 const b=bounds[k], groups=lines[k].map(([x1,y1,x2,y2])=>{
  const n=Math.max(4,Math.ceil(Math.hypot(x2-x1,y2-y1)/32));
  return Array.from({length:n},(_,i)=>{let f=(i+.5)/n;return [(x1+(x2-x1)*f-b.x-b.w/2)/b.w,(y1+(y2-y1)*f-b.y-b.h/2)/b.h];});
 });
 // Nearby blank space plus stroke-width samples resolve width/height ambiguity.
 const neg=[],wide=[],ridges=[];
 for(const [x1,y1,x2,y2] of lines[k]){
  const ridge=[];ridges.push(ridge);
  const horizontal=y1===y2,n=Math.max(4,Math.ceil(Math.hypot(x2-x1,y2-y1)/26));
  for(let i=0;i<n;i++){
   const f=(i+.5)/n,x=x1+(x2-x1)*f,y=y1+(y2-y1)*f;
   const norm=(u,v)=>[(u-b.x-b.w/2)/b.w,(v-b.y-b.h/2)/b.h];
   for(const d of [-6,6])wide.push(norm(x+(horizontal?0:d),y+(horizontal?d:0)));
   // Skip near junctions when generating a blank sample.
   if(f>.12&&f<.88){
   let ends=[];for(const d of [-20,20]){
    const u=x+(horizontal?0:d),v=y+(horizontal?d:0);
    const near=lines[k].some(([a,c,e,g])=>{const dx=e-a,dy=g-c,z=clamp(((u-a)*dx+(v-c)*dy)/(dx*dx+dy*dy));return Math.hypot(u-a-z*dx,v-c-z*dy)<15;});
    if(!near){neg.push(norm(u,v));ends.push(norm(u,v));}
   }if(ends.length===2)ridge.push([norm(x,y),...ends]);
   }
  }
 }
 if(k===1){for(const y of [69,95,150,178])for(const x of [177,263,307,340,435,487,520])neg.push([(x-b.x-b.w/2)/b.w,(y-b.y-b.h/2)/b.h]);}

 return {groups, pos:groups.flat(),neg,wide,ridges};
}
const samples=[makeSamples(0),makeSamples(1)];
function resample(im,max){
 const s=Math.min(1,max/Math.max(im.width,im.height)),w=Math.max(1,Math.round(im.width*s)),h=Math.max(1,Math.round(im.height*s));
 const map=new Float32Array(w*h), light=new Float32Array(w*h), hist=new Uint32Array(256), src=im.data;
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const x0=Math.floor(x*im.width/w),x1=Math.max(x0+1,Math.floor((x+1)*im.width/w)),y0=Math.floor(y*im.height/h),y1=Math.max(y0+1,Math.floor((y+1)*im.height/h));
  let r=0,g=0,b=0,n=0;
  for(let yy=y0;yy<y1;yy++)for(let xx=x0;xx<x1;xx++){const p=(yy*im.width+xx)*4;r+=src[p];g+=src[p+1];b+=src[p+2];n++;}
  const i=y*w+x;light[i]=Math.min(r,g,b)/n;hist[Math.round(light[i])]++;
 }
 let count=0,white=255;for(let i=0;i<256;i++){count+=hist[i];if(count>=w*h*.85){white=i;break;}}
 // Global reference is only a search aid. Actual quality uses local background per mark.
 const scale=Math.max(48,white*.68);
 for(let i=0;i<map.length;i++)map[i]=clamp((white-light[i]-9)/scale);
 return {w,h,map,light,white,sx:w/im.width,sy:h/im.height};
}
function sampleMap(m,x,y){
 if(x<0||y<0||x>m.w-1||y>m.h-1)return 1;
 const ix=x|0,iy=y|0,fx=x-ix,fy=y-iy,p=iy*m.w+ix,q=Math.min(ix+1,m.w-1)-ix,r=(Math.min(iy+1,m.h-1)-iy)*m.w;
 return (m.map[p]*(1-fx)+m.map[p+q]*fx)*(1-fy)+(m.map[p+r]*(1-fx)+m.map[p+r+q]*fx)*fy;
}
function transform(p,x,y){let c=Math.cos(p.a),s=Math.sin(p.a);return {x:p.x+c*x*p.w-s*y*p.h,y:p.y+s*x*p.w+c*y*p.h};}
function span(p){const c=Math.abs(Math.cos(p.a)),s=Math.abs(Math.sin(p.a));return [c*p.w*.5+s*p.h*.5,s*p.w*.5+c*p.h*.5];}
function poseValid(p,m){const [x,y]=span(p);return p.w>=22&&p.h>=12&&p.x-x>=1&&p.y-y>=1&&p.x+x<m.w-1&&p.y+y<m.h-1;}
function fit(m,k,p){
 if(!poseValid(p,m))return {merit:-1};
 const t=samples[k],c=Math.cos(p.a),s=Math.sin(p.a),at=([x,y])=>sampleMap(m,p.x+c*x*p.w-s*y*p.h,p.y+s*x*p.w+c*y*p.h);
 const group=t.ridges.map(g=>g.length?g.reduce((a,z)=>a+Math.max(0,at(z[0])-Math.max(at(z[1]),at(z[2]))),0)/g.length:0);
 const pos=group.reduce((a,b)=>a+b,0)/group.length,neg=t.neg.reduce((a,z)=>a+at(z),0)/t.neg.length;
 const coverage=group.filter(v=>v>.12).length/group.length;
 const widthScore=t.wide.reduce((a,z)=>a+at(z),0)/t.wide.length;
 const merit=pos+.07*widthScore-.10*neg+.03*coverage;
 return {merit,pos,neg,coverage,group};
}
// Refine the stroke edges against the actual reference mask, rather than scoring
// only a few centerline points. This compensates for coarse scale/rotation error.
const denseSamples=bounds.map((b,k)=>{
 const W=TEMPLATE.width,H=TEMPLATE.height,mask=new Uint8Array(W*H),other=new Uint8Array(W*H),pos=[],neg=[];
 for(const [x,y,r,ids] of TEMPLATE.blocks[k])for(const id of ids)mask[(y+(id>>3))*W+x+id%8]=1;
 for(const [x,y,r,ids] of TEMPLATE.blocks[1-k])for(const id of ids)other[(y+(id>>3))*W+x+id%8]=1;
 const norm=(x,y)=>[(x-b.x-b.w/2)/b.w,(y-b.y-b.h/2)/b.h];
 for(let y=b.y-13;y<b.y+b.h+13;y+=5)for(let x=b.x-13;x<b.x+b.w+13;x+=5){
  if(x>=0&&x<W&&y>=0&&y<H&&mask[y*W+x]){pos.push(norm(x,y));continue;}
  let near=false,tooNear=false,otherNear=false;
  for(let dy=-10;dy<=10;dy+=2)for(let dx=-10;dx<=10;dx+=2){const xx=x+dx,yy=y+dy;if(xx<0||xx>=W||yy<0||yy>=H)continue;if(mask[yy*W+xx]){near=true;if(Math.abs(dx)<=4&&Math.abs(dy)<=4)tooNear=true;}if(other[yy*W+xx])otherNear=true;}
  if(near&&!tooNear&&!otherNear)neg.push(norm(x,y));
 }
 return {pos,neg};
});
function denseFit(m,k,p){
 if(!poseValid(p,m))return -1;
 const t=denseSamples[k],c=Math.cos(p.a),s=Math.sin(p.a),mean=arr=>{let v=0;for(const [x,y] of arr)v+=sampleMap(m,p.x+c*x*p.w-s*y*p.h,p.y+s*x*p.w+c*y*p.h);return v/arr.length;};
 return mean(t.pos)-.75*mean(t.neg)+.16*fit(m,k,p).pos;
}
function refineDense(m,k,start){
 let p={...start},best=denseFit(m,k,p);
 for(const step of [1,.5,.25,.12])for(let iter=0;iter<5;iter++){let improved=false;
  for(const [key,d] of [['x',Math.max(1,p.w*.022)*step],['y',Math.max(1,p.h*.04)*step],['w',p.w*.05*step],['h',p.h*.07*step],['a',.045*step]])for(const dir of [-1,1]){
   const q={...p,[key]:p[key]+d*dir},ratio=q.h/q.w/(bounds[k].h/bounds[k].w);
   if(ratio<.70||ratio>1.35||q.w/start.w<.78||q.w/start.w>1.25||q.h/start.h<.78||q.h/start.h>1.25)continue;
   const merit=denseFit(m,k,q);if(merit>best+1e-6){p=q;best=merit;improved=true;}
  }if(!improved)break;
 }
 return {...p,...fit(m,k,p),dense:best};
}
function poseKeyClose(a,b){return Math.hypot(a.x-b.x,a.y-b.y)<Math.min(a.w,b.w)*.12 && Math.abs(Math.log(a.w/b.w))<.18&&Math.abs(Math.sin((a.a-b.a)/2))<.18;}
function addBest(arr,p,n=26){
 if(arr.length>=n&&p.merit<=arr.at(-1).merit)return;
 const j=arr.findIndex(q=>poseKeyClose(q,p));if(j>=0){if(arr[j].merit>=p.merit)return;arr.splice(j,1);}
 let i=arr.findIndex(q=>q.merit<p.merit);if(i<0)i=arr.length;arr.splice(i,0,p);if(arr.length>n)arr.pop();
}
function coarseSearch(m,k){
 const b=bounds[k],t=samples[k],best=[],long=Math.max(m.w,m.h),ratio=b.h/b.w;
 // Search across the image and through rotations. Position/size/angle are not linked across stations.
 for(let width=Math.max(28,long*.12);width<=long*.90;width*=1.13){const height=width*ratio;
  for(let ai=0;ai<(k===0?12:24);ai++){const angle=ai*Math.PI/12,c=Math.cos(angle),s=Math.sin(angle);
   const offset=([x,y])=>{const X=Math.round(c*x*width-s*y*height),Y=Math.round(s*x*width+c*y*height);return [X,Y];};
   const gs=t.ridges.map(g=>g.map(z=>z.map(offset))),all=gs.flat(2);
   const loX=Math.min(...all.map(v=>v[0])),hiX=Math.max(...all.map(v=>v[0])),loY=Math.min(...all.map(v=>v[1])),hiY=Math.max(...all.map(v=>v[1]));
   const gidx=gs.map(g=>g.map(z=>z.map(([x,y])=>y*m.w+x))),stride=Math.max(2,Math.round(width/42));
   const minX=Math.max(1,-loX),maxX=Math.min(m.w-2,m.w-1-hiX),minY=Math.max(1,-loY),maxY=Math.min(m.h-2,m.h-1-hiY);
   for(let y=minY;y<=maxY;y+=stride)for(let x=minX;x<=maxX;x+=stride){const idx=y*m.w+x;
    let pos=0,cov=0;for(const g of gidx){let z=0;for(const [o,a,b] of g)z+=Math.max(0,m.map[idx+o]-Math.max(m.map[idx+a],m.map[idx+b]));z/=Math.max(1,g.length);pos+=z;if(z>.12)cov++;}pos/=gidx.length;
    const merit=pos+.04*cov/gidx.length;
    if(merit>.07)addBest(best,{x,y,w:width,h:height,a:angle,merit},34);
   }
  }
 }
 return best;
}
function refine(m,k,start){
 let p={...start},best=fit(m,k,p).merit;
 // Coordinate descent: translation, size, aspect, and orientation may change independently.
 for(const step of [1,.5,.25,.12]){
  for(let iter=0;iter<6;iter++){let improved=false;
   for(const [key,d] of [['x',Math.max(1,p.w*.035)*step],['y',Math.max(1,p.h*.06)*step],['w',p.w*.065*step],['h',p.h*.09*step],['a',.095*step]]){
    for(const dir of [-1,1]){const q={...p,[key]:p[key]+dir*d},ratio=q.h/q.w/(bounds[k].h/bounds[k].w);if(ratio<.70||ratio>1.35)continue;
     const m0=fit(m,k,q).merit;if(m0>best+1e-5){p=q;best=m0;improved=true;}}
   }
   if(!improved)break;
  }
 }
 return {...p,...fit(m,k,p)};
}
function findMark(coarse,fine,k){
 const seeds=coarseSearch(coarse,k),out=[];
 for(const seed of seeds){const s=fine.w/coarse.w,p=refine(fine,k,{x:seed.x*s,y:seed.y*fine.h/coarse.h,w:seed.w*s,h:seed.h*s,a:seed.a});
  addBest(out,p,12);
 }
 return out;
}
function pixel(im,x,y){
 if(x<0||y<0||x>im.width-1||y>im.height-1)return null;
 const u=x|0,v=y|0,fx=x-u,fy=y-v,i=(v*im.width+u)*4,j=Math.min(u+1,im.width-1)-u,l=(Math.min(v+1,im.height-1)-v)*im.width*4;
 return [0,1,2].map(k=>(im.data[i+k]*(1-fx)+im.data[i+j*4+k]*fx)*(1-fy)+(im.data[i+l+k]*(1-fx)+im.data[i+l+j*4+k]*fx)*fy);
}
const quantile=(a,q)=>{a.sort((x,y)=>x-y);return a[Math.min(a.length-1,Math.floor(a.length*q))]??0;};
function measure(im,k,p,details=true){
 const b=bounds[k],t=samples[k],coords=(x,y)=>transform(p,(x-b.x-b.w/2)/b.w,(y-b.y-b.h/2)/b.h),read=(x,y)=>{const pt=coords(x,y);return pixel(im,pt.x,pt.y);};
 const bgSamples=t.neg.map(([x,y])=>{const q=transform(p,x,y);return pixel(im,q.x,q.y);}).filter(Boolean);
 if(bgSamples.length<8)return null;
 const white=[0,1,2].map(c=>quantile(bgSamples.map(z=>z[c]),.75));
 const contrast=rgb=>rgb?Math.max(0,...white.map((w,i)=>w-rgb[i])):0;
 let all=[],groups=[];
 for(const [x,y,ref,ids] of TEMPLATE.blocks[k]){
  let vals=[];for(const id of ids){const rgb=read(x+id%8,y+(id>>3));const v=contrast(rgb);vals.push(v);all.push(v);}
  groups.push({x,y,ref,ids,vals});
 }
 const scale=Math.max(55,quantile(all,.93)),bgInk=quantile(bgSamples.map(contrast),.5);
 let observed=0,expected=0,shape=0,n=0;const defects=[];
 for(const g of groups){let v=0;for(const z of g.vals)v+=clamp((z-12)/(scale-12));const r=v/Math.max(.01,g.ref);shape+=g.ids.length*clamp(r/.20);n+=g.ids.length;observed+=Math.min(v,g.ref);expected+=g.ref;
  if(details&&r<.72){const quad=[[g.x,g.y],[g.x+8,g.y],[g.x+8,g.y+8],[g.x,g.y+8]].map(([x,y])=>coords(x,y));defects.push({quad,strength:clamp(r),station:k+1});}
 }
 shape/=n;const ink=observed/expected;
 return {shape,ink,raw:(shape+ink)/2,defects,white,scale,bgInk,pose:p,found:true};
}
// Independent calibration against the two supplied images; coefficients below are
// checked by the supplied repeatable tests, not accuracy claims on new real samples.
const CAL={good:[.980,.966],mid:[.740,.740]};
function score(raw,k){const r=clamp(raw/CAL.good[k]),m=CAL.mid[k];return Math.round(clamp(r<=m?50*r/m:50+50*(r-m)/(1-m),1,100));}
function missing(){return {found:false,shape:0,ink:0,raw:0,score:0,defects:[]};}
const cross=(o,a,b)=>(a.x-o.x)*(b.y-o.y)-(a.y-o.y)*(b.x-o.x);
export function orderCorners(points){
 if(points.length!==4)throw Error('Four corners required');const cx=points.reduce((s,p)=>s+p.x,0)/4,cy=points.reduce((s,p)=>s+p.y,0)/4;
 let q=points.slice().sort((a,b)=>Math.atan2(a.y-cy,a.x-cx)-Math.atan2(b.y-cy,b.x-cx));
 if(q.some((p,i)=>cross(p,q[(i+1)%4],q[(i+2)%4])<=0))throw Error('Invalid quadrilateral');
 const len=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y),u=len(q[0],q[1])+len(q[2],q[3]),v=len(q[1],q[2])+len(q[3],q[0]);
 if(Math.min(u,v)<100||Math.max(u,v)/Math.min(u,v)>3)throw Error('Invalid plate proportions');
 if(u<v)q=[q[1],q[2],q[3],q[0]];return q;
}
export function rectify(image,q){
 const [a,b,c,d]=q,dx=b.x-c.x,dy=b.y-c.y,ex=d.x-c.x,ey=d.y-c.y,sx=a.x-b.x+c.x-d.x,sy=a.y-b.y+c.y-d.y,det=dx*ey-ex*dy;
 if(Math.abs(det)<1e-6)throw Error('Invalid corners');const g=(sx*ey-ex*sy)/det,h=(dx*sy-sx*dy)/det,ax=b.x-a.x+g*b.x,ay=b.y-a.y+g*b.y,bx=d.x-a.x+h*d.x,by=d.y-a.y+h*d.y;
 // The reference plate has a landscape ratio around 1.5; manual alignment is optional.
 const width=720,height=480,data=new Uint8ClampedArray(width*height*4);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){let u=x/(width-1),v=y/(height-1),z=g*u+h*v+1,xx=(ax*u+bx*v+a.x)/z,yy=(ay*u+by*v+a.y)/z;let rgb=pixel(image,xx,yy);if(!rgb)rgb=pixel(image,clamp(xx,0,image.width-1),clamp(yy,0,image.height-1));let i=(y*width+x)*4;data.set(rgb||[255,255,255],i);data[i+3]=255;}
 return {width,height,data};
}
function fullPose(p,m,im){return {...p,x:p.x/m.sx,y:p.y/m.sy,w:p.w/m.sx,h:p.h/m.sy};}
// White substrate is located independently of ink. Searching for the plate also keeps
// background keyboards, logos, cables and table edges out of the inspection area.
const edgeSamples=[0,1,2,3].map(k=>Array.from({length:15},(_,i)=>{const v=(i+.5)/15*.88-.44;return k<2?[[v,k===0?-.47:.47],[v,k===0?-.52:.52],[v,k===0?-.575:.575]]:[[k===2?-.47:.47,v],[k===2?-.52:.52,v],[k===2?-.575:.575,v]];}));
const boardInterior=Array.from({length:9},(_,j)=>Array.from({length:13},(_,i)=>[(i+.5)/13*.89-.445,(j+.5)/9*.89-.445])).flat();
function boardAt(m,x,y){if(x<0||y<0||x>m.w-1||y>m.h-1)return null;const ix=Math.round(x),iy=Math.round(y);return m.light[iy*m.w+ix];}
function boardFit(m,p){
 if(!poseValid(p,m))return {merit:-1};
 const c=Math.cos(p.a),s=Math.sin(p.a),at=([x,y])=>boardAt(m,p.x+c*x*p.w-s*y*p.h,p.y+s*x*p.w+c*y*p.h),threshold=Math.max(105,m.white-67);
 let inside=0,bright=0;for(const z of boardInterior){const v=at(z);if(v==null)return {merit:-1};inside+=v;if(v>=threshold)bright++;}inside/=boardInterior.length;bright/=boardInterior.length;
 if(bright<.65)return {merit:-1};
 let ed=[],edgeBright=0,n=0,ins=0;for(const group of edgeSamples){let score=0;for(const [u,v,w] of group){const i=at(u),o=at(v),far=at(w);if(i==null)continue;ins+=i;n++;if(i>=threshold)edgeBright++;if(o==null)continue;const d=far==null?i-o:.7*(i-o)+.3*(i-far);score+=clamp(d/55,-.45,1); }ed.push(score/group.length);}
 ins/=Math.max(n,1);edgeBright/=Math.max(n,1);const edge=ed.reduce((a,b)=>a+b,0)/4;
 const area=p.w*p.h/(m.w*m.h),merit=bright*.14+(inside/255)*.13+edgeBright*.35+(ins/255)*.20+edge*.65+Math.min(.13,area*.3);
 return {merit,bright,edge,ed,area,inside,edgeBright};
}
export function findPlate(image){const m=resample(image,140),long=Math.max(m.w,m.h),best=[];
 for(let w=long*.55;w<=long*.99;w*=1.095){for(const ratio of [1.40,1.55,1.72])for(let i=0;i<12;i++){
  const p={w,h:w/ratio,a:i*Math.PI/12};const [sx,sy]=span(p),stride=Math.max(3,Math.round(w/17));
  for(let y=Math.ceil(sy)+1;y<m.h-sy-1;y+=stride)for(let x=Math.ceil(sx)+1;x<m.w-sx-1;x+=stride){const q={...p,x,y},r=boardFit(m,q);if(r.merit>.32)addBest(best,{...q,...r},10);}
 }}
 const fine=resample(image,350);let out=[];
 for(const r of best){let s=fine.w/m.w,p={...r,x:r.x*s,y:r.y*fine.h/m.h,w:r.w*s,h:r.h*s};let value=boardFit(fine,p).merit;
  for(const step of [1,.5,.25,.125])for(let j=0;j<7;j++){let improved=false;for(const [k,d] of [['x',p.w*.035*step],['y',p.h*.04*step],['w',p.w*.05*step],['h',p.h*.06*step],['a',.07*step]])for(const dir of [-1,1]){const q={...p,[k]:p[k]+dir*d};if(q.w/q.h<1.2||q.w/q.h>1.85)continue;const v=boardFit(fine,q).merit;if(v>value){p=q;value=v;improved=true;}}if(!improved)break;}
  addBest(out,{...p,...boardFit(fine,p)},5);
 }
 const p=out[0];if(!p||p.bright<.68||p.edge<.10||p.area<.25||p.edgeBright<.82||p.ed.filter(e=>e>.12).length<2)return null;
 const original=fullPose(p,fine,image);return {pose:original,corners:[[-.5,-.5],[.5,-.5],[.5,.5],[-.5,.5]].map(([x,y])=>transform(original,x,y)),quality:p};
}

// Mask only pixels close to the already recognized stroke, not its whole bounding box.
// This allows both marks to move independently, even inside/outside the other mark.
function excludeMark(map,p,k){
 const result={...map,map:map.map.slice()},c=Math.cos(p.a),s=Math.sin(p.a),b=bounds[k];
 const segments=lines[k].map(([x1,y1,x2,y2])=>[transform(p,(x1-b.x-b.w/2)/b.w,(y1-b.y-b.h/2)/b.h),transform(p,(x2-b.x-b.w/2)/b.w,(y2-b.y-b.h/2)/b.h)]);
 const rad=Math.max(1.5,p.h*(k===0?.068:.09));
 for(const [a,b] of segments){let x0=Math.max(0,Math.floor(Math.min(a.x,b.x)-rad)),x1=Math.min(map.w-1,Math.ceil(Math.max(a.x,b.x)+rad)),y0=Math.max(0,Math.floor(Math.min(a.y,b.y)-rad)),y1=Math.min(map.h-1,Math.ceil(Math.max(a.y,b.y)+rad)),dx=b.x-a.x,dy=b.y-a.y,len=dx*dx+dy*dy;
  for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){let u=clamp(((x-a.x)*dx+(y-a.y)*dy)/len),d=Math.hypot(x-a.x-u*dx,y-a.y-u*dy);if(d<=rad)result.map[y*map.w+x]=0;}
 }
 return result;
}
function toCoarse(p,fine,coarse){return {...p,x:p.x*coarse.w/fine.w,y:p.y*coarse.h/fine.h,w:p.w*coarse.w/fine.w,h:p.h*coarse.h/fine.h};}
// V2.1: propose both shapes independently, verify their stroke geometry, then
// choose a compatible pair. Never erase a suspected shape before looking for IE.
// Connected components add precise size/position proposals to the global search.
function componentSeeds(m,k){
 const out=[],b=bounds[k],ratio=b.w/b.h;
 for(const threshold of [.24,.48]){
  const seen=new Uint8Array(m.w*m.h),queue=new Int32Array(m.w*m.h),components=[];
  for(let i=0;i<seen.length;i++){
   if(seen[i]||m.map[i]<threshold)continue;
   let head=0,tail=1;queue[0]=i;seen[i]=1;
   let x0=m.w,x1=0,y0=m.h,y1=0;
   while(head<tail){const at=queue[head++],x=at%m.w,y=(at/m.w)|0;x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);
    for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
     const u=x+dx,v=y+dy,j=v*m.w+u;if(u<0||v<0||u>=m.w||v>=m.h||seen[j]||m.map[j]<threshold)continue;seen[j]=1;queue[tail++]=j;
    }
   }
   const w=x1-x0+1,h=y1-y0+1;
   if(tail>=18&&w>=5&&h>=5&&tail<seen.length*.35&&w<m.w*.96&&h<m.h*.96)components.push({x0,x1,y0,y1,n:tail});
  }
  components.sort((a,b)=>b.n-a.n);components.length=Math.min(components.length,24);
  const propose=(r)=>{const w=r.x1-r.x0+1,h=r.y1-r.y0+1;if(Math.max(w,h)<24||Math.min(w,h)<12)return;
   const landscape=w>=h,ww=Math.max(w,h),hh=Math.min(w,h),rr=ww/hh/ratio;if(rr<.70||rr>1.40)return;
   const x=(r.x0+r.x1)/2,y=(r.y0+r.y1)/2;
   for(const angle of landscape?(k===0?[0]:[0,Math.PI]):(k===0?[Math.PI/2]:[Math.PI/2,3*Math.PI/2])){
    const q={x,y,w:ww,h:hh,a:angle};const f=fit(m,k,q);if(f.merit>.12)addBest(out,{...q,...f},14);
   }
  };
  for(const r of components)propose(r);
  if(k===1)for(let i=0;i<components.length;i++)for(let j=i+1;j<components.length;j++){
   const a=components[i],b=components[j];const wa=a.x1-a.x0+1,ha=a.y1-a.y0+1,wb=b.x1-b.x0+1,hb=b.y1-b.y0+1;
   if(a.n/b.n>8||b.n/a.n>8)continue;
   const horizontal=Math.abs((a.y0+a.y1)-(b.y0+b.y1))<Math.max(ha,hb)*.30&&Math.min(ha,hb)/Math.max(ha,hb)>.62&&Math.min(a.x1,b.x1)<Math.max(a.x0,b.x0);
   const vertical=Math.abs((a.x0+a.x1)-(b.x0+b.x1))<Math.max(wa,wb)*.30&&Math.min(wa,wb)/Math.max(wa,wb)>.62&&Math.min(a.y1,b.y1)<Math.max(a.y0,b.y0);
   if(horizontal||vertical)propose({x0:Math.min(a.x0,b.x0),x1:Math.max(a.x1,b.x1),y0:Math.min(a.y0,b.y0),y1:Math.max(a.y1,b.y1)});
  }
 }
 return out;
}
// Each model has its own stroke tests: four sides for a frame; the I stem,
// E stem and E middle arm for IE. Use local contrast and a small transverse
// tolerance, so thickness, pen hue, and minor camera rotation do not decide identity.
function strokeEvidence(m,k,p){
 const b=bounds[k],norm=(x,y)=>[(x-b.x-b.w/2)/b.w,(y-b.y-b.h/2)/b.h],at=(x,y)=>{const q=transform(p,...norm(x,y));return sampleMap(m,q.x,q.y);};
 const groups=lines[k].map(([x1,y1,x2,y2])=>{let sum=0,hit=0,n=0;const horizontal=y1===y2;const count=Math.max(10,Math.ceil(Math.hypot(x2-x1,y2-y1)/12));
  for(let i=0;i<count;i++){
   const t=.07+.86*(i+.5)/count,x=x1+(x2-x1)*t,y=y1+(y2-y1)*t;
   let v=0;for(const d of [-5,0,5])v=Math.max(v,at(x+(horizontal?0:d),y+(horizontal?d:0)));
   const blank=Math.min(at(x+(horizontal?0:-22),y+(horizontal?-22:0)),at(x+(horizontal?0:22),y+(horizontal?22:0)));
   const z=Math.max(0,v-blank);sum+=z;hit+=z>=.16?1:0;n++;
  }return {mean:sum/n,hit:hit/n};});
 const hit=groups.map(g=>g.hit),mean=groups.map(g=>g.mean),average=hit.reduce((a,b)=>a+b,0)/hit.length;
 const distinct=k===0?hit.filter(x=>x>=.33).length>=3&&Math.min(hit[0],hit[1])>=.36&&Math.max(hit[2],hit[3])>=.42:
  hit[1]>=.36&&hit[4]>=.36&&hit[5]>=.33&&hit.filter(x=>x>=.30).length>=5&&Math.max(hit[0],hit[2])>=.40;
 const weakest=k===0?Math.min(...hit):Math.min(hit[1],hit[4],hit[5]);
 return {groups,hit,mean,average,weakest,distinct};
}
// Compute overlap only on the ink supported by the image, not on the bounding
// boxes. A nested IE is fine, but two competing explanations of its strokes are not.
function strokeSegments(p,k){const b=bounds[k];return lines[k].map(([x,y,u,v])=>[transform(p,(x-b.x-b.w/2)/b.w,(y-b.y-b.h/2)/b.h),transform(p,(u-b.x-b.w/2)/b.w,(v-b.y-b.h/2)/b.h)]);}
function distanceToSegment(pt,a,b){const x=b.x-a.x,y=b.y-a.y,d=x*x+y*y,t=clamp(((pt.x-a.x)*x+(pt.y-a.y)*y)/Math.max(d,1e-6));return Math.hypot(pt.x-a.x-t*x,pt.y-a.y-t*y);}
function sharedInk(m,a,b){
 const segments=[strokeSegments(a,0),strokeSegments(b,1)],poses=[a,b];
 return [0,1].map(k=>{let all=0,shared=0;const other=1-k,rad=Math.max(2,poses[other].h*(other===0?.065:.085));
  for(const [u,v] of segments[k]){const n=Math.max(4,Math.ceil(Math.hypot(u.x-v.x,u.y-v.y)/3));for(let i=0;i<n;i++){const t=(i+.5)/n,pt={x:u.x+(v.x-u.x)*t,y:u.y+(v.y-u.y)*t},z=sampleMap(m,pt.x,pt.y);if(z<.14)continue;all+=z;if(segments[other].some(([x,y])=>distanceToSegment(pt,x,y)<rad))shared+=z;}}
  return shared/Math.max(.01,all);
 });
}
function platePreference(p,plate,m,frame){if(!plate)return 0;
 const q=plate.pose,pp=fullPose(p,m,frame),c=Math.cos(q.a),s=Math.sin(q.a);
 let count=0;for(const [x,y] of [[-.5,-.5],[.5,-.5],[.5,.5],[-.5,.5],[0,0]]){const z=transform(pp,x,y),dx=z.x-q.x,dy=z.y-q.y;if(Math.abs(c*dx+s*dy)<q.w*.60&&Math.abs(-s*dx+c*dy)<q.h*.60)count++;}
 // Plate detection is a soft hint. Incorrect substrate cropping must not veto a real mark.
 if(count===0&&q.edge>.30)return -1; // unrelated background well outside a confidently found plate
 return .045*count/5;
}
function collectCandidates(frame,coarse,fine,k,plate){
 const proposals=findMark(coarse,fine,k);
 for(const s of componentSeeds(fine,k))proposals.push(refine(fine,k,s),s);
 // Preserve different sizes/poses until after dense fitting. Do not trust coarse winner alone.
 const filtered=[];for(const p of proposals){if(p.merit>.12)addBest(filtered,p,22);}
 const out=[];
 for(const seed of filtered){
  const p=refineDense(fine,k,seed);if(p.dense<.12)continue;
  const e=strokeEvidence(fine,k,p);if(!e.distinct||e.average<.37)continue;
  const m=measure(frame,k,fullPose(p,fine,frame),false);
  if(!m||Math.min(...m.white)<85||m.raw<.25||m.bgInk>45)continue;
  // Evidence of the complete shape ranks first; dense coverage then distinguishes
  // the correct width from coincidental pieces of neighboring marks.
  const confidence=.39*e.average+.18*e.weakest+.24*clamp(p.dense)+.15*m.raw+.04*clamp(p.pos)+platePreference(p,plate,fine,frame);
  if(confidence<.35)continue;
  addBest(out,{...p,merit:confidence,fitMerit:p.merit,evidence:e,measurement:m},12);
 }
 return out;
}
export function inspect(image,manualCorners=null){
 if(!image||Math.min(image.width,image.height)<160)return {ok:false,reason:'image'};
 const frame=manualCorners?rectify(image,orderCorners(manualCorners)):image;
 const coarse=resample(frame,224),fine=resample(frame,448),plate=manualCorners?null:findPlate(image);
 const ca=collectCandidates(frame,coarse,fine,0,plate),cb=collectCandidates(frame,coarse,fine,1,plate);
 // Choose independently unless both candidates explain substantially the same ink.
 // A weak candidate cannot hide a strong one, even when found first.
 function choosePair(){let best={value:-1,a:null,b:null};
 for(const a of [null,...ca])for(const b of [null,...cb]){
  if(a&&b){const [r1,r2]=sharedInk(fine,a,b);if(Math.max(r1,r2)>.38||Math.min(r1,r2)>.22)continue;}
  const value=(a?Math.max(0,a.merit-.31):0)+(b?Math.max(0,b.merit-.31):0);
  if(value>best.value)best={value,a,b};
 }return best;}
 let best=choosePair();
 // Only after an independent match is confirmed, search residual ink for a weak/missing companion.
 if(best.a&&best.a.merit>=.68&&(!best.b||best.b.merit<.66)){
  for(const p of collectCandidates(frame,excludeMark(coarse,toCoarse(best.a,fine,coarse),0),excludeMark(fine,best.a,0),1,plate))addBest(cb,p,12);
  best=choosePair();
 }
 if(best.b&&best.b.merit>=.72&&(!best.a||best.a.merit<.60)){
  for(const p of collectCandidates(frame,excludeMark(coarse,toCoarse(best.b,fine,coarse),1),excludeMark(fine,best.b,1),0,plate))addBest(ca,p,12);
  best=choosePair();
 }
 const stations=[best.a,best.b].map((p,k)=>{
  if(!p)return missing();const full=fullPose(p,fine,frame),pose={x:full.x,y:full.y,w:full.w,h:full.h,a:full.a};
  const m=measure(frame,k,pose);return {...m,score:score(m.raw,k),match:p.merit,coverage:p.evidence.average};
 });
 if(!stations.some(s=>s.found)){
  if(!manualCorners)return {ok:false,reason:'no_marks',frame};
  let bright=0;for(let i=0;i<fine.light.length;i++)if(fine.light[i]>Math.max(100,fine.white-38))bright++;
  if(bright/fine.light.length<.8||fine.white<130)return {ok:false,reason:'uncertain',frame};
 }
 return {ok:true,manual:!!manualCorners,frame,stations,partial:stations.some(s=>!s.found),diagnostics:[ca.slice(0,4),cb.slice(0,4)].map(a=>a.map(({measurement,...p})=>p))};
}
