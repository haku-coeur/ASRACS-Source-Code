import test from 'node:test';
import assert from 'node:assert/strict';
import { openSerial } from '../js/serial.js';

function fakePort() {
  let resolveRead;
  let releasedReader=false;
  let releasedWriter=false;
  let closeCount=0;
  const writes=[];
  const reader={
    read:()=>new Promise(resolve=>{ resolveRead=resolve; }),
    cancel:async()=>{ resolveRead?.({done:true}); },
    releaseLock:()=>{ releasedReader=true; },
  };
  const writer={write:async bytes=>writes.push(new TextDecoder().decode(bytes)),releaseLock:()=>{releasedWriter=true;}};
  const port={open:async()=>{},close:async()=>{closeCount++;},readable:{getReader:()=>reader},writable:{getWriter:()=>writer}};
  return {port,writes,deliver:bytes=>resolveRead({value:new TextEncoder().encode(bytes),done:false}),end:()=>resolveRead({done:true}),get cleaned(){return releasedReader&&releasedWriter&&closeCount===1}};
}

test('serial transport frames chunks, writes LF and cleans locks on explicit close', async () => {
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{serial:{}}});
  const fake=fakePort(); const lines=[]; let closeCalls=0;
  const transport=await openSerial({port:fake.port,onLine:line=>lines.push(line),onClose:()=>closeCalls++});
  fake.deliver('I,ASRACS,1,'); await new Promise(resolve=>setTimeout(resolve,0));
  fake.deliver('B,1,INHIBITED\r\n'); await new Promise(resolve=>setTimeout(resolve,0));
  assert.deepEqual(lines,['I,ASRACS,1,B,1,INHIBITED']);
  await transport.send('Q,1\n'); assert.deepEqual(fake.writes,['Q,1\n']);
  await transport.close(); await transport.close();
  assert.equal(fake.cleaned,true); assert.equal(closeCalls,1);
});

test('unexpected serial end closes and notifies once', async () => {
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{serial:{}}});
  const fake=fakePort(); let closeCalls=0;
  await openSerial({port:fake.port,onClose:()=>closeCalls++});
  fake.end(); await new Promise(resolve=>setTimeout(resolve,15));
  assert.equal(fake.cleaned,true); assert.equal(closeCalls,1);
});

test('overlong frame is discarded through LF and next valid frame survives', async () => {
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{serial:{}}});
  const fake=fakePort(); const lines=[];
  const transport=await openSerial({port:fake.port,onLine:line=>lines.push(line)});
  fake.deliver('X'.repeat(513));
  await new Promise(resolve=>setTimeout(resolve,0));
  fake.deliver('I,ASRACS,1,B,9,INHIBITED\n');
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.deepEqual(lines,[]);
  fake.deliver('I,ASRACS,1,B,9,INHIBITED\n');
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.deepEqual(lines,['I,ASRACS,1,B,9,INHIBITED']);
  await transport.close();
});
