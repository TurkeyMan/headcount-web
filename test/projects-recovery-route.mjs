import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import vm from 'node:vm';
import {acceptTool,createWriteJournal,writeRefs} from '../src/web/core/write-journal.js';
const ref=process.argv.find(arg=>arg.startsWith('--source-ref='))?.slice(13);
const source=ref?execFileSync('git',['show',ref+':src/web/index.html'],{encoding:'utf8'}):readFileSync(new URL('../src/web/index.html',import.meta.url),'utf8');
const slice=(start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));
// The page's tool() and project scope run against the real write journal, with storage and the network doubled.
let stored=null,id=0,mounted;
const journal=createWriteJournal({storage:{getItem:()=>stored,setItem:(key,value)=>{stored=value;}},key:'writes',pageId:'page',newId:()=>String(++id),
 company:'alpha',headers:{},hrefFor:(company,route)=>'/c/'+company+'/'+route,fetch:async()=>({ok:false,status:502,text:async()=>'{cut-off'})});
const journalRows=()=>JSON.parse(stored??'[]');
const c=vm.createContext({COMPANY:'alpha',API:'/api/company/alpha/',PAGE_ID:'page',contextEpoch:1,injectedContext:undefined,companyBinding:null,normalProjects:null,
 location:{hash:'#/projects/a'},journal,acceptTool,writeRefs,renderUnknownWrites(){},
 el:()=>({}),mountProjects:options=>{mounted=options;return {setContext(){}};},shell:{viewHost:{append(){}},setSidebar(){},setViewAvailable(){}},
 api(){throw Error('No read expected');},console});
vm.runInContext(slice('async function tool(', '// The write journal (core')+'\n'+slice('const sendWrite =','window.addEventListener(')+'\n'+slice('function mountNormalProjects(', 'let memberPresentation;'),c);
c.mountNormalProjects({id:'alpha',name:'Alpha'});
await assert.rejects(mounted.scope().tool('project_define',{slug:'b',name:'Project B'}),/Outcome unknown/);
assert.equal(journalRows().length,1);assert.equal(journalRows()[0].route,'#/projects/b');assert.equal(journalRows()[0].company,'alpha');assert.equal(journalRows()[0].state,'unknown');
stored=null;await assert.rejects(mounted.scope().tool('project_define',{slug:'new',name:'Create target'}),/Outcome unknown/);assert.equal(journalRows()[0].route,'#/projects/new');
stored=null;c.location.hash='#/tickets/T-3';await assert.rejects(c.tool('ticket_note',{ticket:3}),/Outcome unknown/);assert.equal(journalRows()[0].route,'#/tickets/T-3');
console.log('PASS actual normal Project scope + journal: selected B and typed creation target override stale A; generic writes retain current-route default, unknown is never replayed.');
