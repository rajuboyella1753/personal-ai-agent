import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {createMemory} from "./memory.mjs";
const dir=fs.mkdtempSync(path.join(os.tmpdir(),"manoj-test-"));
const file=path.join(dir,"memory.sqlite");
let log=[], actions=[];
const io={show:t=>log.push(t),run:t=>actions.push(t),folder:()=>dir,openFolder:t=>actions.push(t)};
let m=createMemory(io,file);
const say=(s,n=true)=>m.handle(s,n);
test("Manoj offline commands",async t=>{
 try {
  await t.test("ordinary and risky commands stay on the original route",async()=>{
    for(const s of ["show tasks","shutdown","confirm","open chrome","git push","close youtube","show ask","copy","take screenshot","open it in vs code","battery health","type remember my city is abc"]) assert.equal(await say(s),false,s);
    assert.equal(fs.existsSync(file),false);
  });
  await t.test("aliases and app context",async()=>{
    for(const s of ["show task","display my tasks","list tasks"]) await say(s);
    assert.deepEqual(actions,Array(3).fill("show tasks"));
    await say("launch chrome"); await say("open it again"); await say("switch back to it");
    assert.deepEqual(actions.slice(-3),["open chrome","open chrome","switch to chrome"]);
  });
  await t.test("confirmation, cancel and restart",async()=>{
    assert.equal(await say("remember my city is Delhi",false),false);
    await say("remember my city is Delhi"); await say("cancel"); await say("recall my city"); assert.equal(log.at(-1),"No saved value");
    await say("remember my city is Bengaluru"); await say("confirm"); m.close(); m=createMemory(io,file);
    await say("what is my city"); assert.equal(log.at(-1),"city: bengaluru");
    await say("forget my city"); await say("confirm"); await say("recall my city"); assert.equal(log.at(-1),"No saved value");
  });
  await t.test("browser and project",async()=>{
    await say("remember my favourite browser is Brave");await say("confirm");await say("open my favorite browser");assert.equal(actions.at(-1),"open brave");
    await say("remember this folder as my project"); await say("confirm"); await say("open my project");assert.equal(actions.at(-1),dir);
  });
  await t.test("safe routine and blocked steps",async()=>{
    await say("learn routine coding means open VS Code and start both servers");await say("confirm");
    actions=[];await say("run routine coding");assert.deepEqual(actions,[]);await say("confirm");assert.deepEqual(actions,["open vs code","start both"]);
    await say("learn routine bad means open chrome and shutdown"); assert.equal(await say("confirm"),false);
    assert.equal(actions.length,2);
  });
 } finally {m.close();fs.rmSync(dir,{recursive:true,force:true});}
});
