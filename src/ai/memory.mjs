import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const apps = ['chrome','brave','vs code','notepad','youtube'];
const allowed = new Set([...apps.map(a => 'open '+a), 'show tasks','battery health',
  'drive space','health check','start both','start backend','start frontend']);
export const phrases = ['show task','display tasks','list tasks','show my tasks',
  'show memory','open my project','open my favorite browser','open it again',
  'switch back to it','remember this folder as my project','memory help',
  'remember my favorite browser is brave','remember my favorite browser is chrome'];

function normalize(s) {
  return s.toLowerCase().replace(/[.,?!]/g,' ').replace(/\s+/g,' ').trim()
    .replace(/\bfavourite\b/g,'favorite').replace(/\bv ?s ?code\b/g,'vs code')
    .replace(/\bgoogle chrome\b/g,'chrome').replace(/\bbrave browser\b/g,'brave');
}
function intent(s) {
  if (/^start (both|frontend|backend)( servers?)?$/.test(s)) return s.replace(/ servers?$/, '');
  if (/^(show|list|display|read)( me)? (my |the )?tasks?$|^tasks? (list|chupinchu)$/.test(s)) return 'show tasks';
  if (/^(check my laptop condition|why is my laptop slow|check laptop health)$/.test(s)) return 'health check';
  return s.replace(/^(launch|start|bring up) (the )?/,'open ')
    .replace(/^(.+) open (chey|cheyyi)$/,'open $1').replace(/^start both servers$/,'start both');
}
export function createMemory(io, file = path.join(process.env.LOCALAPPDATA || os.homedir(),'Manoj','memory.sqlite')) {
  let db, last, pending;
  function store() {
    if (!db) {
      const { DatabaseSync } = require('node:sqlite');
      fs.mkdirSync(path.dirname(file),{recursive:true});
      const conn = new DatabaseSync(file);
      try {
        conn.exec('CREATE TABLE IF NOT EXISTS memory (kind TEXT, name TEXT, value TEXT NOT NULL, PRIMARY KEY(kind,name))');
        db = conn;
      } catch(e) { conn.close(); throw e; }
    }
    return db;
  }
  const get = (kind,key) => store().prepare('SELECT value FROM memory WHERE kind=? AND name=?').get(kind,key)?.value;
  function ask(label,action) {
    pending = {action, expires:Date.now()+20000};
    io.show(label+' | Manoj confirm / cancel (20s)','ask');
  }
  function save(kind,key,value) {
    ask('Save '+key+' = '+value+'?', () => {
      store().prepare('INSERT OR REPLACE INTO memory VALUES (?,?,?)').run(kind,key,value);
      io.show('Saved: '+key);
    });
  }
  function rememberApp(action) {
    if (apps.some(a => action==='open '+a || action==='switch to '+a))
      last = {app:action.replace(/^(open|switch to) /,''), time:Date.now()};
    if (/^close\b/.test(action)) last = null;
  }
  async function dispatch(action) {
    rememberApp(action);
    await io.run(action);
  }
  async function route(s,named) {
    s = normalize(s);
    if (pending && named && /^(confirm|yes confirm|cancel)$/.test(s)) {
      const req = pending;
      pending = null;
      if (s==='cancel' || Date.now()>req.expires) return io.show('Cancelled or timed out');
      return req.action();
    }
    pending = null;
    const cmd = intent(s);
    if (cmd==='show tasks' && s!==cmd) return dispatch(cmd);
    if (!named) return false;
    if (s==='memory help') return io.show('Remember my city is Bengaluru | Recall my city | Show memory | Forget my city');
    if (/^show (my )?(memory|memories|routines)$/.test(s)) {
      const rows = store().prepare('SELECT kind,name FROM memory ORDER BY kind,name').all();
      return io.show(rows.map(r=>r.kind+': '+r.name).join(', ') || 'Memory empty');
    }
    if (/^remember (this|current) folder as my project$/.test(s))
      return save('fact','project',io.folder());
    let m = s.match(/^remember (?:that )?(?:my )?(.+?) is (.+)$/);
    if (m) {
      const key = m[1].replace(/^project folder$/,'project');
      if (!/^[a-z][a-z0-9 ]{0,39}$/.test(key) || /password|secret|token|pin\b|api key|otp/.test(key) || m[2].length>150)
        return io.show('Use a short, non-sensitive label and value','error');
      if (key==='project') return io.show('Say: remember this folder as my project','ask');
      if (key==='favorite browser' && !['chrome','brave'].includes(m[2])) return io.show('Choose Chrome or Brave','ask');
      return save('fact',key,m[2]);
    }
    m = s.match(/^(?:recall (?:my )?|what is my |what's my )(.+)$/);
    if (m) {
      const value = get('fact',m[1]);
      if (value) return io.show(m[1]+': '+value);
      if (s.startsWith('recall ') || ['favorite browser','project'].includes(m[1])) return io.show('No saved value');
      return false;
    }
    if (s==='open my favorite browser') {
      const app = get('fact','favorite browser');
      return ['brave','chrome'].includes(app) ? dispatch('open '+app) : io.show('Remember my favorite browser is Brave');
    }
    if (s==='open my project') {
      const folder = get('fact','project');
      if (!folder || !/^[a-z]:[\\/]/i.test(folder) || !fs.statSync(folder,{throwIfNoEntry:false})?.isDirectory())
        return io.show('Project missing. Say: remember this folder as my project','error');
      return io.openFolder(folder);
    }
    if (s==='open it again' || s==='switch back to it') {
      if (!last || Date.now()-last.time>120000) return io.show('Please name the app');
      return dispatch((s==='open it again'?'open ':'switch to ')+last.app);
    }
    m = s.match(/^forget (routine |my )?(.+)$/);
    if (m) {
      const kind = m[1]==='routine '?'routine':'fact', key=m[2];
      if (!get(kind,key)) return io.show('Nothing saved for '+key);
      return ask('Forget '+key+'?',()=>{
        store().prepare('DELETE FROM memory WHERE kind=? AND name=?').run(kind,key);
        io.show('Forgot '+key);
      });
    }
    m = s.match(/^(?:learn|save) routine ([a-z ]{1,32}?) (?:means|as) (.+)$/);
    if (m) {
      const steps = m[2].split(/ (?:and then|then|and) /).map(intent);
      if (!valid(steps)) return io.show('Use 1-4 supported steps. Start servers only as the last step.','error');
      return save('routine',m[1],JSON.stringify(steps));
    }
    m = s.match(/^run routine (.+)$/);
    if (m) {
      const steps = JSON.parse(get('routine',m[1]) || 'null');
      if (!valid(steps)) return io.show('Unknown or unsupported routine','error');
      return ask('Run '+steps.join(' then ')+'?',async()=>{
        for (const step of steps) await dispatch(step);
      });
    }
    if (cmd!==s && allowed.has(cmd)) return dispatch(cmd);
    return false;
  }
  function valid(steps) {
    return Array.isArray(steps) && steps.length>0 && steps.length<=4 &&
      steps.every((step,i)=>allowed.has(step) && (!step.startsWith('start ') || i===steps.length-1));
  }
  return {
    rememberApp, cancel:()=>{pending=null;}, close:()=>{db?.close(); db=null;},
    async handle(s,named) {
      try { return (await route(s,named))!==false; }
      catch(e) { io.show('Memory/action unavailable: '+e.message,'error'); return true; }
    }
  };
}
