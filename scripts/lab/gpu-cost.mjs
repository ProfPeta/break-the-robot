import {chromium} from 'playwright';
const [w,h,dpr]=[390,844,2];
const b=await chromium.launch({executablePath:'/opt/pw-browsers/chromium',args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const c=await b.newContext({viewport:{width:w,height:h},deviceScaleFactor:dpr});const p=await c.newPage();
await p.goto('http://127.0.0.1:5173/?hook=1&seed=3&quality=0');await p.waitForFunction(()=>window.btr?.ready,null,{timeout:90000});await p.click('#begin');await p.waitForTimeout(2500);
console.log(JSON.stringify(await p.evaluate(async()=>{
 const v=btr.viewer,r=v.renderer,gl=r.getContext();const px=new Uint8Array(4);
 r.info.autoReset=false;
 const t=(n=6)=>{const a=[];for(let i=0;i<n;i++){r.info.reset();const s=performance.now();v.draw(0.5);const js=performance.now()-s;gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,px);a.push([performance.now()-s,js]);}a.sort((x,y)=>x[0]-y[0]);return {ms:+a[n>>1][0].toFixed(0),js:+a[n>>1][1].toFixed(1),calls:r.info.render.calls,tris:r.info.render.triangles}};
 const o={};o.full=t();
 v.floorMesh.visible=false;o.noFloor=t();v.floorMesh.visible=true;
 v.hall.object.visible=false;o.noHall=t();v.hall.object.visible=true;
 v.sun.light.castShadow=false;t(2);o.noShadow=t();v.sun.light.castShadow=true;t(2);
 const dm=v.drawMirror;v.drawMirror=()=>{};o.noMirrorPass=t();v.drawMirror=dm;
 const vis=v.bodies.map(x=>x.visible);const d=v.draw.bind(v);
 const rb=v.robots.splice(0);rb.forEach(q=>[...q.full,q.coarse].forEach(m=>m.visible=false));o.noRobot=t();v.robots.push(...rb);
 v.setQuality({tier:0,scale:0.5});o.half=t();v.setQuality({tier:1,scale:0.8});o.step2=t();v.setQuality({tier:2,scale:0.55});o.last=t();
 return o;}),null,1));await b.close();
