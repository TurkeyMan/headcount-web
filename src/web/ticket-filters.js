// The ticket filter panel. The filter model itself is in core/ticket-filters.js.
import { TICKET_STATES, filterTickets, ticketFilterParams, ticketFilterState } from './core/ticket-filters.js';
export { TICKET_STATES, filterTickets, ticketFilterParams, ticketFilterState };
const unique=values=>[...new Set(Array.isArray(values)?values:[])];
function node(tag,attrs={},...children) {
  const result=document.createElement(tag);
  for(const [key,value] of Object.entries(attrs)) {
    if(key.startsWith('on'))result.addEventListener(key.slice(2),value);
    else if(value!=null)result.setAttribute(key,String(value));
  }
  for(const child of children.flat(Infinity))if(child!=null)result.append(child.nodeType?child:document.createTextNode(String(child)));
  return result;
}
/** The caller owns transport, company/project scope and selected detail. Counts
 * describe the supplied visible loaded records, not an uncapped tag vocabulary. */
export function createTicketFilters({host,onChange,onRequest,onLoadMore,onRefresh,showQuery=false,initialState={}}) {
  let state=ticketFilterState(initialState),tickets=[],page={},disposed=false,pending=false,error=false,lastResult=null;
  const query=node('input',{type:'search','aria-label':'Search loaded tickets',placeholder:'Search loaded tickets',oninput:()=>{
    setState({...state,query:query.value});
  }});query.value=state.query;
  const stateChoices=node('div',{class:'ticket-filter-choices'}),tagChoices=node('div',{class:'ticket-filter-choices'});
  const stateLegend=node('legend',{},'State'),tagLegend=node('legend',{tabindex:'-1'},'Tags');
  const count=node('p',{class:'ticket-filter-count',role:'status','aria-live':'polite'});
  const cap=node('p',{class:'ticket-filter-limit',role:'note'});
  const clear=node('button',{type:'button','data-filter-key':'clear',onclick:()=>setState({})},'Clear filters');
  const more=node('button',{type:'button','data-filter-key':'more',onclick:()=>{pending=true;render();onLoadMore?.();}},'Load more matching tickets');
  const refresh=node('button',{type:'button','data-filter-key':'refresh',onclick:()=>{pending=true;error=false;render();onRefresh?.(state);}},'Refresh results');
  const root=node('section',{class:'ticket-filters','aria-label':'Ticket filters'},showQuery?query:null,
    showQuery?node('p',{class:'ticket-filter-hint'},'Text searches loaded matches only. State and Tags apply before paging.'):null,
    node('fieldset',{},stateLegend,node('p',{class:'ticket-filter-hint'},'Any selected state; no selection shows every state.'),stateChoices),
    node('fieldset',{},tagLegend,node('p',{class:'ticket-filter-hint'},'Every selected tag must match.'),tagChoices),clear,refresh,count,more,cap);
  host.replaceChildren(root);
  const toggle=(group,value)=>setState({...state,[group]:state[group].includes(value)?state[group].filter(v=>v!==value):[...state[group],value]});
  const chip=(label,key,pressed,action)=>node('button',{type:'button',class:'ticket-filter-chip','aria-pressed':String(pressed),'data-filter-key':key,onclick:action},label);
  function render() {
    if(disposed)return;
    root.setAttribute('aria-busy',String(pending));
    const active=document.activeElement,focusKey=root.contains(active)?active.getAttribute('data-filter-key'):null;
    const result=filterTickets(tickets,state),waiting=pending||error;
    stateChoices.replaceChildren(...result.states.map(s=>chip(s.value.replaceAll('_',' ')+(waiting?'':` ${s.count}`),'state:'+s.value,s.selected,()=>toggle('states',s.value))));
    const tagNames=waiting&&lastResult?unique([...lastResult.tags.map(t=>t.tag),...state.tags]).sort():result.tags.map(t=>t.tag);
    const tagNodes=tagNames.map(tag=>chip(tag+(waiting?'':` ${result.tags.find(t=>t.tag===tag)?.count||0}`),'tag:'+tag,state.tags.includes(tag),()=>toggle('tags',tag)));
    tagChoices.replaceChildren(...(tagNodes.length?tagNodes:[node('span',{class:'ticket-filter-hint'},'No overlapping tags.')]));
    count.textContent=pending?'Updating matching tickets…':error?'Update failed; previous results remain. Refresh to try again.':`${result.visible.length} visible loaded tickets`;
    more.hidden=!onLoadMore||!page.next_cursor;more.disabled=pending||error;refresh.hidden=!onRefresh;refresh.disabled=pending;
    cap.hidden=page.total==null;
    cap.textContent=cap.hidden?'':`Latest query: ${page.total} matching tickets, ${page.consistency||'live'} at ${page.as_of||'the last request'}. Filters apply before ${page.limit||200}-row pages. Tag counts describe visible loaded tickets. Changes between pages can move or remove matches; Refresh results restarts paging.`;
    if(focusKey) {
      const target=[...root.querySelectorAll('[data-filter-key]')].find(n=>n.getAttribute('data-filter-key')===focusKey);
      (target||tagLegend).focus({preventScroll:true});
    }
    if(!waiting){lastResult=result;onChange?.(result);}
  }
  function setState(next){state=ticketFilterState(next);query.value=state.query;pending=!!onRequest;error=false;render();onRequest?.(state);}
  function update(nextPage){
    if(disposed)return;tickets=Array.isArray(nextPage)?nextPage:nextPage.tickets||[];pending=false;error=false;
    page=Array.isArray(nextPage)?{}:nextPage;render();
  }
  function setPending(value=true){pending=value;error=false;render();}
  function fail(){pending=false;error=true;render();}
  function dispose(){disposed=true;host.replaceChildren();}
  render();return {update,setState,setPending,fail,snapshot:()=>state,dispose};
}
