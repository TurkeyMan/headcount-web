// Ticket filtering: the states a ticket can be in, a normalised filter selection, matching and counts.
export const TICKET_STATES=Object.freeze(['backlog','open','in_progress','blocked','review','signed_off','done','cancelled']);
const unique=values=>[...new Set(Array.isArray(values)?values:[])];
export function ticketFilterState(value={}) {
  return Object.freeze({states:Object.freeze(unique(value.states).filter(s=>TICKET_STATES.includes(s))),
    tags:Object.freeze(unique(value.tags).filter(t=>typeof t==='string'&&t.length).sort()),query:String(value.query||'')});
}
export function filterTickets(tickets,selection={}) {
  const state=ticketFilterState(selection),query=state.query.trim().toLocaleLowerCase();
  const visible=tickets.filter(t=>(!state.states.length||state.states.includes(t.status))&&state.tags.every(tag=>(t.tags||[]).includes(tag))&&
    (!query||[t.ref,t.title,t.label,t.assignee,t.status,t.now].filter(Boolean).join(' ').toLocaleLowerCase().includes(query)));
  const counts=new Map();
  for(const ticket of visible)for(const tag of unique(ticket.tags))counts.set(tag,(counts.get(tag)||0)+1);
  const tags=unique([...counts.keys(),...state.tags]).sort().map(tag=>Object.freeze({tag,count:counts.get(tag)||0,selected:state.tags.includes(tag)}));
  const states=TICKET_STATES.map(value=>Object.freeze({value,count:visible.filter(t=>t.status===value).length,selected:state.states.includes(value)}));
  return Object.freeze({state,visible:Object.freeze(visible),tags:Object.freeze(tags),states:Object.freeze(states)});
}
export function ticketFilterParams(selection={},cursor=null,project=null) {
  const state=ticketFilterState(selection),params=new URLSearchParams({filters:'1'});
  for(const value of state.states)params.append('state',value);
  for(const value of state.tags)params.append('tag',value);
  if(cursor)params.set('cursor',cursor);if(project)params.set('project',project);
  return params;
}
