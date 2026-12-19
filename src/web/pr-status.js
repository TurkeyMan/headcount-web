import { octicon } from './octicons.js';
import { prLinkLabel as label, prLinks, prStateNames as names } from './core/pr-links.js';
export { prLinks };
function picture(link,doc) {
  const name = link.state === 'merged' ? 'git-merge' : link.state === 'draft' ? 'git-pull-request-draft' : 'git-pull-request';
  const fragment=doc.createDocumentFragment();fragment.append(octicon(name,doc));
  if(link.state==='failed') {const badge=doc.createElement('span');badge.className='pr-failure';badge.append(octicon('x-circle',doc));fragment.append(badge);}
  return fragment;
}
function guard(node,current) {
  const click=event=>{if(!current()){event.preventDefault();event.stopPropagation();}};
  node.addEventListener('click',click);node.addEventListener('auxclick',click);
}
function anchor(link,{doc,current},compact) {
  const a=doc.createElement('a');a.className=(compact?'row-pr ':'pr-choice ')+'pr-'+link.state;
  a.href=link.url;a.target='_blank';a.rel='noopener noreferrer';a.title=label(link);a.setAttribute('aria-label',label(link));
  a.append(picture(link,doc));if(!compact)a.append(doc.createTextNode(`${link.shorthand ?? `${link.repository}#${link.number}`} · ${names[link.state]}`));
  guard(a,current);return a;
}
export function prControl(values,{doc=document,current=()=>true,choose}) {
  const links=prLinks(values);if(!links.length)return null;
  if(links.length===1)return anchor(links[0],{doc,current},true);
  const button=doc.createElement('button');button.type='button';button.className='row-pr pr-unknown';
  button.title=`Choose among ${links.length} declared pull requests`;
  button.setAttribute('aria-label',button.title);button.setAttribute('aria-haspopup','dialog');
  button.append(octicon('git-pull-request',doc));
  const count=doc.createElement('span');count.className='pr-count';count.textContent=String(links.length);button.append(count);
  button.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();if(current())choose(event.currentTarget);});
  return button;
}
export function prChoices(values,{doc=document,current=()=>true}) {
  const list=doc.createElement('div');list.className='pr-choices';
  for(const link of prLinks(values))list.append(anchor(link,{doc,current},false));
  return list;
}
