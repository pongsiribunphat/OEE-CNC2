/* Native 3D renderer: WebGL when available; perspective Canvas2D mesh fallback.
   No network/library download. Shared geometry and orbit camera. */
import {add,sub,mul,dot,cross,norm,clamp,STATIONS,MECHANISMS,SENSORS,SENSOR_LAMP_Z,PATHS,pathAt,deckY} from './twin3d-model.js?v=4.0.4';
const TAU=Math.PI*2;
const I=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
export function transform(x=0,y=0,z=0,yaw=0,roll=0,sx=1,sy=1,sz=1){
 const c=Math.cos(yaw),s=Math.sin(yaw),a=Math.cos(roll),b=Math.sin(roll);
 return [a*c*sx,b*c*sx,-s*sx,0,-b*sy,a*sy,0,0,a*s*sz,b*s*sz,c*sz,0,x,y,z,1];
}
export function point(m,p){return [m[0]*p[0]+m[4]*p[1]+m[8]*p[2]+m[12],m[1]*p[0]+m[5]*p[1]+m[9]*p[2]+m[13],m[2]*p[0]+m[6]*p[1]+m[10]*p[2]+m[14]];}
const direction=(m,p)=>norm([m[0]*p[0]+m[4]*p[1]+m[8]*p[2],m[1]*p[0]+m[5]*p[1]+m[9]*p[2],m[2]*p[0]+m[6]*p[1]+m[10]*p[2]]);
function matMul(a,b){const out=[];for(let c=0;c<4;c++)for(let r=0;r<4;r++)out[c*4+r]=a[r]*b[c*4]+a[4+r]*b[c*4+1]+a[8+r]*b[c*4+2]+a[12+r]*b[c*4+3];return out;}
function perspective(fov,aspect,n=.08,f=100){const q=1/Math.tan(fov/2);return [q/aspect,0,0,0,0,q,0,0,0,0,(f+n)/(n-f),-1,0,0,2*f*n/(n-f),0];}
export function cameraBasis(c){const e=c.elev,y=c.yaw;const eye=add(c.target,[Math.sin(y)*Math.cos(e)*c.dist,Math.sin(e)*c.dist,Math.cos(y)*Math.cos(e)*c.dist]);const f=norm(sub(c.target,eye)),r=norm(cross(f,[0,1,0])),u=cross(r,f);return {eye,f,r,u};}
export function fitDistance(camera,aspect,focus='all'){
 const basis=cameraBasis({...camera,dist:1}),tan=Math.tan(camera.fov/2),tx=tan*aspect;let d=1;
 const corners=(x0,x1,y0,y1,z0,z1)=>[x0,x1].flatMap(x=>[y0,y1].flatMap(y=>[z0,z1].map(z=>[x,y,z])));
 const bounds=focus==='all'?[...corners(-7.55,7.55,-.36,0,-2.4,2.4),...corners(4.14,6.82,.15,3.16,-1.62,1.62),...corners(.06,2.85,1.88,4.55,-1.86,1.86),...corners(-4.35,-1.34,1,3.65,-1.86,1.86),...corners(-6.45,-4.3,.12,1.25,-1.62,1.62)]:corners(camera.target[0]-1.95,camera.target[0]+1.7,camera.target[1]-1.08,camera.target[1]+1.65,-1.86,1.86);
 for(const p0 of bounds){const p=sub(p0,camera.target);d=Math.max(d,Math.abs(dot(p,basis.r))/(tx*.91)-dot(p,basis.f),Math.abs(dot(p,basis.u))/(tan*.88)-dot(p,basis.f));}return d+.15;
}
export function project(p,basis,fov,w,h){const q=sub(p,basis.eye),depth=dot(q,basis.f);if(depth<.08)return null;const k=h/(2*Math.tan(fov/2)*depth);return {x:w/2+dot(q,basis.r)*k,y:h/2-dot(q,basis.u)*k,depth};}
const lights=[norm([-.45,.9,.62]),norm([.7,.4,-.65])];
function shade(c,n,light){const k=(light?.68:.55)+Math.max(0,dot(n,lights[0]))*(light?.48:.53)+Math.max(0,dot(n,lights[1]))*.14;return c.map((x,i)=>clamp(x*k+(light?.025:([.018,.027,.036][i]))));}
function flatten(mesh){if(mesh.data)return mesh.data;let out=[];for(const f of mesh.faces)for(let j=1;j<f.pts.length-1;j++)for(const p of [f.pts[0],f.pts[j],f.pts[j+1]])out.push(...p,...f.n,...f.c);mesh.data=new Float32Array(out);return mesh.data;}
function glRenderer(canvas){
 const gl=canvas.getContext('webgl',{alpha:true,antialias:false,premultipliedAlpha:false,powerPreference:'default',preserveDrawingBuffer:false})||canvas.getContext('experimental-webgl');if(!gl)return null;
 const vert=`attribute vec3 aPosition;attribute vec3 aNormal;attribute vec3 aColor;uniform mat4 uVP;uniform mat4 uModel;uniform vec3 uInvScale;uniform float uLight;uniform vec3 uTint;varying vec3 vColor;void main(){vec3 n=normalize(mat3(uModel)*(aNormal*uInvScale));vec3 l=normalize(vec3(-.45,.9,.62));vec3 l2=normalize(vec3(.7,.4,-.65));float k=mix(.55,.68,uLight)+max(dot(n,l),0.)*mix(.53,.48,uLight)+max(dot(n,l2),0.)*.14;vColor=clamp(aColor*uTint*k+mix(vec3(.018,.027,.036),vec3(.025),uLight),0.,1.);gl_Position=uVP*uModel*vec4(aPosition,1.);}`;
 const frag=`precision mediump float;varying vec3 vColor;void main(){gl_FragColor=vec4(vColor,1.);}`;
 function compile(type,src){const sh=gl.createShader(type);gl.shaderSource(sh,src);gl.compileShader(sh);if(!gl.getShaderParameter(sh,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(sh));return sh;}
 const p=gl.createProgram(),vs=compile(gl.VERTEX_SHADER,vert),fs=compile(gl.FRAGMENT_SHADER,frag);gl.attachShader(p,vs);gl.attachShader(p,fs);gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw new Error(gl.getProgramInfoLog(p));gl.deleteShader(vs);gl.deleteShader(fs);gl.useProgram(p);gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LEQUAL);gl.disable(gl.CULL_FACE);gl.clearColor(0,0,0,0);
 const attrs=['aPosition','aNormal','aColor'].map(n=>gl.getAttribLocation(p,n)),u=Object.fromEntries(['uVP','uModel','uInvScale','uLight','uTint'].map(n=>[n,gl.getUniformLocation(p,n)]));for(const a of attrs)gl.enableVertexAttribArray(a);
 const buffers=new Map();let lastLight=null;
 function buffer(mesh){if(buffers.has(mesh))return buffers.get(mesh);const d=flatten(mesh),b=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.bufferData(gl.ARRAY_BUFFER,d,gl.STATIC_DRAW);const v={b,count:d.length/9};buffers.set(mesh,v);return v;}
 return {kind:'WebGL',render(objects,c,basis,w,h,light){gl.viewport(0,0,w,h);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);gl.useProgram(p);const {r,u:up,f,eye}=basis;const view=[r[0],up[0],-f[0],0,r[1],up[1],-f[1],0,r[2],up[2],-f[2],0,-dot(r,eye),-dot(up,eye),dot(f,eye),1];gl.uniformMatrix4fv(u.uVP,false,new Float32Array(matMul(perspective(c.fov,w/h),view)));if(lastLight!==light){gl.uniform1f(u.uLight,light?1:0);lastLight=light;}
 for(const obj of objects){const v=buffer(obj.mesh),m=obj.m||I;gl.bindBuffer(gl.ARRAY_BUFFER,v.b);for(let j=0;j<3;j++)gl.vertexAttribPointer(attrs[j],3,gl.FLOAT,false,36,j*12);gl.uniformMatrix4fv(u.uModel,false,new Float32Array(m));const sc=[Math.hypot(m[0],m[1],m[2]),Math.hypot(m[4],m[5],m[6]),Math.hypot(m[8],m[9],m[10])];gl.uniform3fv(u.uInvScale,new Float32Array(sc.map(x=>1/Math.max(.00001,x*x))));gl.uniform3fv(u.uTint,new Float32Array(obj.tint||[1,1,1]));gl.drawArrays(gl.TRIANGLES,0,v.count);}
 },dispose(){for(const v of buffers.values())gl.deleteBuffer(v.b);buffers.clear();gl.deleteProgram(p);}};
}
function canvasRenderer(canvas){
 const ctx=canvas.getContext('2d',{alpha:true});if(!ctx)throw new Error('Canvas unavailable');
 // Cache static projections for a stationary camera; dynamic pieces share the same depth ordering.
 let staticKey='',cached=[];
 function projectObject(o,basis,c,w,h,light,faces){const m=o.m||I,identity=!o.m,tint=o.tint||[1,1,1];for(const f of o.mesh.faces){const p0=identity?f.pts[0]:point(m,f.pts[0]),n=identity?f.n:direction(m,f.n);if(dot(n,sub(basis.eye,p0))<=.0001)continue;const p=[];let dep=0,valid=true;for(let j=0;j<f.pts.length;j++){const v=project(j===0?p0:identity?f.pts[j]:point(m,f.pts[j]),basis,c.fov,w,h);if(!v){valid=false;break;}dep+=v.depth;p.push(v);}if(!valid)continue;const color=shade(f.c.map((x,i)=>x*tint[i]),n,light).map(x=>Math.round(x*255));faces.push({p,dep:dep/p.length,fill:`rgb(${color.join(',')})`});}}
 return {kind:'Canvas 3D',render(objects,c,basis,w,h,light){ctx.clearRect(0,0,w,h);const key=[w,h,light,c.yaw,c.elev,c.dist,...c.target].join('|');if(key!==staticKey){cached=[];for(const o of objects)if(o.static)projectObject(o,basis,c,w,h,light,cached);cached.sort((a,b)=>b.dep-a.dep);staticKey=key;}
 const dynamic=[];for(const o of objects)if(!o.static)projectObject(o,basis,c,w,h,light,dynamic);dynamic.sort((a,b)=>b.dep-a.dep);let a=0,b=0;ctx.lineJoin='round';ctx.lineWidth=.5;let color='';while(a<cached.length||b<dynamic.length){const f=b>=dynamic.length||(a<cached.length&&cached[a].dep>=dynamic[b].dep)?cached[a++]:dynamic[b++];if(color!==f.fill){color=f.fill;ctx.fillStyle=color;ctx.strokeStyle=color;}if(!f.path){const path=new Path2D();path.moveTo(f.p[0].x,f.p[0].y);for(let i=1;i<f.p.length;i++)path.lineTo(f.p[i].x,f.p[i].y);path.closePath();f.path=path;}ctx.fill(f.path);ctx.stroke(f.path);}},dispose(){cached=[];}};
}
export function createRenderer(canvas,{forceCanvas=false}={}){if(!forceCanvas){try{const r=glRenderer(canvas);if(r)return {renderer:r,canvas};}catch(e){console.warn('3D WebGL fallback',e);const next=canvas.cloneNode(false);canvas.replaceWith(next);canvas=next;}}return {renderer:canvasRenderer(canvas),canvas};}
function lineObject(mesh,a,b,board){const dx=b[1]-a[1],dz=b[0]-a[0],l=Math.hypot(dx,dz);if(l<.0001)return null;const pos=point(board,[(a[1]+b[1])/2,.056,(a[0]+b[0])/2]);const yaw=Math.atan2(-dz,dx);return {mesh,m:transform(...pos,yaw,Math.atan2(board[1],board[0]),l+.016,.006,.046)};}
// Fixed deck and workpiece; upright assembly travels longitudinally, with independent transverse and vertical marker axes.
const staticScenes=new WeakMap();
export function sceneObjects(model,frame,light){
 let cache=staticScenes.get(model);if(!cache){cache=[null,null];staticScenes.set(model,cache);}const k=light?1:0;
 if(!cache[k])cache[k]=[{mesh:model.floor,static:true,tint:light?[1.8,1.65,1.5]:[1,1,1]},{mesh:model.grid,static:true,tint:light?[1.42,1.37,1.28]:[.73,.85,.86]},{mesh:model.body,static:true}];
 const objs=cache[k].slice();
 for(let i=0;i<2;i++){
  const st=STATIONS[i],mech=MECHANISMS[i],pose=frame.mechanisms[i],head=frame.heads[i];
  objs.push({mesh:model.gantries[i],m:transform(head.x,st.y,0)});
  objs.push({mesh:model.carriages[i],m:transform(head.x,st.y,head.z)});
  objs.push({mesh:model.pens[i],m:transform(head.x,head.penY,head.z)});
  objs.push({mesh:model.pushers[i],m:transform(pose.push,mech.y-.16*(1-pose.lift),0)});
  objs.push({mesh:model.stoppers[i],m:transform(mech.stop,mech.y-.22*(1-pose.stop),0)});
 }
 for(const plate of frame.plates|| (frame.plateVisible?[frame]:[])){const roll=plate.roll??(plate.transfer||plate.phase==='IDLE'||plate.phase==='S1_ENTER'?Math.atan2(deckY(plate.x+.05)-deckY(plate.x-.05),.1):0);const board=transform(plate.x,plate.y,0,0,roll),paths=PATHS.map((p,i)=>pathAt(p,plate.progress[i]));objs.push({mesh:model.plate,m:board});for(let i=0;i<2;i++)for(const ink of paths[i].ink){const o=lineObject(i===0?model.ink:model.redInk,ink.a,ink.b,board);if(o)objs.push(o);}}
 for(let i=0;i<3;i++)if(frame.sensor[i]){const s=SENSORS[i];objs.push({mesh:model.lamps[i],m:transform(s.x,s.y+.19,SENSOR_LAMP_Z)});}
 return objs;
}
