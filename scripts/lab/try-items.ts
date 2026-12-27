import { createSim } from '../../tests/helpers/assets';
import { pushOf, placeOf, throwOf, vacuumOf, windOf, bowlOf, swingOf, SWING_TIME } from '../../src/game/items';
const sim:any=await createSim(); const m=sim.model,d=sim.data; const B='robot/torso_link', tid=m.body(B).id;
const P=()=>[d.xpos[3*tid],d.xpos[3*tid+1],d.xpos[3*tid+2]];
const only=process.argv[2]; const R=Number(process.argv[3]??1);
const cs:any={none:null};
for(const s of [.2,.3,.4,.5,.7,1]) cs['side'+s]=()=>pushOf(B,[0,1],s);
for(const s of [.3,.5,.7,1]) {cs['back'+s]=()=>pushOf(B,[1,0],s);cs['front'+s]=()=>pushOf(B,[-1,0],s);}
for(const o of [.4,.6,.8]) for(const k of ['banana','ice','crate','bar','jack']) cs[k+o]=(p:any)=>placeOf(k as any,p[0]+o,p[1]+(k==='banana'||k==='jack'?.1:0),0);
cs.vac=(p:any)=>vacuumOf(p[0]+.4,p[1]-2,[0,1]); cs.vacf=(p:any)=>vacuumOf(p[0]+3,p[1],[-1,0]);
cs.bowl=(p:any)=>bowlOf(p[0]+.25,p[1]-2,[0,1]); cs.bowlf=(p:any)=>bowlOf(p[0]+2.5,p[1]+.1,[-1,0]);
cs.swing=(p:any)=>swingOf(p[0]+.6*SWING_TIME,p[1],[0,1]); cs.swingb=(p:any)=>swingOf(p[0]+.6*SWING_TIME,p[1],[1,0]);cs.swingf=(p:any)=>swingOf(p[0]+.6*SWING_TIME-.2,p[1],[-1,0]);
for(const k of ['ball','cake','fish','pan']) for(const z of [.3,1.1]) cs[k+z]=(p:any)=>throwOf(k as any,[p[0]+.05,p[1],z],[0,1],[.6,0]);
cs.wind=()=>windOf([0,1]);
for(const k in cs){ if(only&&only!=='all'&&!k.startsWith(only)) continue; let fell=0,maxz=0,maxv=0,air=0,t=0; const n=6; const seeds=[]; let ms=0,steps=0;
 for(let sd=0;sd<n;sd++){ sim.reset(sd+3,{scenario:{command:[.6,0,0],friction:1,robots:R}}); const t0=performance.now(); for(let i=0;i<100+sd*5;i++) await sim.step(); if(cs[k]) sim.applyInput(cs[k](P()));
  let a=0; let f=-1; for(let i=0;i<250;i++){ await sim.step(); const s=sim.getState(); const pz=d.xpos[3*sim.pelvisBody+2]; maxz=Math.max(maxz,pz); maxv=Math.max(maxv,Math.hypot(d.qvel[0],d.qvel[1],d.qvel[2])); let mz=9; for(const b of sim.robots[0].bodies) mz=Math.min(mz,d.xpos[3*b+2]); a=mz>.13?a+1:0; air=Math.max(air,a); if(s.fallen&&f<0){f=i;} if(f>=0&&i>f+100)break;} ms+=performance.now()-t0; steps+=sim.tick; if(f>=0)fell++; seeds.push(f); }
 console.log(k.padEnd(10),`fell ${fell}/${n}`,'at',seeds.join(' ').padEnd(26),'maxz',maxz.toFixed(2),'v',maxv.toFixed(1),'air',(air/50).toFixed(2),'ms/step',(ms/steps).toFixed(2)); }
