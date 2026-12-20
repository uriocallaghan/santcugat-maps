// Les rutes es basen en el topònim oficial. Els àlies només afecten la cerca.
export const slug = name => name.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase()
  .replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
const aliases = {
  girona:['Gerona','Gérone'], lleida:['Lérida'],
  barcelona:['Barcelone','Barcellona','Barna','BCN'], tarragona:['Tarragone'],
  figueres:['Figueras'], terrassa:['Tarrasa'], 'la-seu-d-urgell':['Seo de Urgel'],
  'sant-cugat-del-valles':['San Cugat del Vallés'],
  'sant-boi-de-llobregat':['San Baudilio de Llobregat'],
  'sant-adria-de-besos':['San Adrián de Besós'],
  'l-hospitalet-de-llobregat':['Hospitalet de Llobregat'],
  'sant-feliu-de-llobregat':['San Feliú de Llobregat'],
  'santa-coloma-de-gramenet':['Santa Coloma de Gramanet'],
  'el-prat-de-llobregat':['Prat de Llobregat'],
  'vilanova-i-la-geltru':['Villanueva y Geltrú'],
  'la-bisbal-d-emporda':['La Bisbal del Ampurdán'],
  'sant-carles-de-la-rapita':['La Ràpita'], 'la-rapita':['Sant Carles de la Ràpita','San Carlos de la Rápita'],
  'vielha-e-mijaran':['Viella','Vielha','Viella y Medio Arán','Viella i Mitjaran'],
  'naut-aran':['Alto Arán','Alt Aran'], 'es-bordes':['Les Bordes','Las Bordas'],
  'bossost':['Bosost'], 'la-vall-de-boi':['Valle de Bohí'],
  roses:['Rosas'], 'sant-feliu-de-guixols':['San Feliú de Guíxols'],
  'la-pobla-de-segur':['Puebla de Segur'], 'palau-solita-i-plegamans':['Palau de Plegamans'],
};
const normalize = s => slug(s).replaceAll('-','');
const cache = new WeakMap();
function variants(map) {
  if (!cache.has(map)) {
    const name=slug(map.name);
    const forms=[name,...(aliases[name] || []),...(map.aliases || [])];
    if (/^(sant|santa)-/.test(name)) forms.push(name.replace(/^sant-/, 'san-'),name.replace(/^santa?-/, 'st-'));
    cache.set(map,[...new Set(forms.map(normalize))]);
  }
  return cache.get(map);
}

// Distància de Damerau restringida. Compara també amb l'inici de noms llargs.
function distance(term,name,limit) {
  if (name.length+limit<term.length) return limit+1;
  const n=Math.min(name.length,term.length+limit);
  let prev=Array.from({length:n+1},(_,i)=>i), older;
  for(let i=1;i<=term.length;i++) {
    const row=[i];
    let best=i;
    for(let j=1;j<=n;j++){
      let d=Math.min(prev[j]+1,row[j-1]+1,prev[j-1]+Number(term[i-1]!==name[j-1]));
      if(i>1 && j>1 && term[i-2]===name[j-1] && term[i-1]===name[j-2]) d=Math.min(d,older[j-2]+1);
      row.push(d);best=Math.min(best,d);
    }
    if(best>limit)return limit+1;
    older=prev;prev=row;
  }
  return Math.min(...prev.slice(Math.max(1,term.length-limit)));
}
export function searchMaps(maps,query) {
  const term=normalize(query);
  if(!term)return maps;
  const words=query.split(/\s+/).map(normalize).filter(Boolean);
  const hits=[[],[],[],[],[],[]];
  const limit=term.length<4||term.length>48?0:term.length<8?1:2;
  for(const map of maps) {
    const names=variants(map);
    if(names.includes(term))hits[0].push(map);
    else if(names.some(n=>n.startsWith(term)))hits[1].push(map);
    else if(names.some(n=>n.includes(term)))hits[2].push(map);
    else if(words.length>1&&names.some(n=>words.every(w=>n.includes(w))))hits[3].push(map);
  }
  if(limit&&!hits.some(group=>group.length)){
    for(const map of maps){
      const d=Math.min(...variants(map).map(n=>distance(term,n,limit)));
      if(d<=limit)hits[3+d].push(map);
    }
  }
  return hits.flat();
}
export function placeUrl(map,href,view) {
  const url=new URL(href);
  url.pathname=map.id===null?'/':'/catalunya/'+slug(map.name);
  url.search='';
  if(view)for(const axis of ['x','z','h'])url.searchParams.set(axis,String(+view[axis].toFixed(3)));
  return url;
}
