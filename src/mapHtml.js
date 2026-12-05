// The main map runs MapLibre GL inside a WebView: pan / pinch / rotate are handled by the web map,
// so they work regardless of native map-library gesture bugs. RN <-> map talk via postMessage.
export const mapHtml = (center) => `<!doctype html><html><head>
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<link rel="stylesheet" href="https://unpkg.com/maplibre-gl@5.24.1/dist/maplibre-gl.css">
<style>html,body,#m{margin:0;height:100%;background:#000;overflow:hidden;touch-action:none}
.maplibregl-ctrl-attrib{background:rgba(0,0,0,.5)!important;font-size:9px}.maplibregl-ctrl-attrib a{color:#888!important}
.maplibregl-ctrl-bottom-right{bottom:96px}</style></head><body><div id="m"></div>
<script src="https://unpkg.com/maplibre-gl@5.24.1/dist/maplibre-gl.js"></script>
<script>
const send = o => (window.ReactNativeWebView ? window.ReactNativeWebView.postMessage(JSON.stringify(o)) : parent.postMessage(JSON.stringify(o), '*'));
const fc = f => ({type:'FeatureCollection', features:f});
const pt = (c, p={}) => ({type:'Feature', properties:p, geometry:{type:'Point', coordinates:[c.longitude, c.latitude]}});
function ring(c, r, n=64){ const out=[]; for(let k=0;k<=n;k++){ const a=2*Math.PI*k/n;
  out.push([c.longitude + r*Math.sin(a)/(111320*Math.cos(c.latitude*Math.PI/180)), c.latitude + r*Math.cos(a)/110540]); } return out; }
const map = new maplibregl.Map({container:'m', style:'https://tiles.openfreemap.org/styles/dark',
  center:[${center.longitude}, ${center.latitude}], zoom:15.3, attributionControl:{compact:true}, pitchWithRotate:false, dragRotate:false});
map.touchZoomRotate.disableRotation();
let ready=false, pending=null;
map.on('load', () => {
  const set=(id,p,v)=>map.getLayer(id)&&map.setPaintProperty(id,p,v);
  set('background','background-color','#000'); set('water','fill-color','#0B0D10'); set('landuse_park','fill-color','#060807');
  set('landuse_residential','fill-opacity',0); set('highway_minor','line-color','#1C1E22'); set('highway_major_inner','line-color','#26292E'); set('highway_major_casing','line-color','#2E3238');
  if (map.getLayer('building')) map.setPaintProperty('building','fill-color','#0B0C0E');
  for (const s of ['zones','targets','route','acc','me','obs']) map.addSource(s,{type:'geojson',data:fc([])});
  map.addLayer({id:'acc',type:'fill',source:'acc',paint:{'fill-color':'#FF5FA2','fill-opacity':0.12}});
  map.addLayer({id:'zf',type:'fill',source:'zones',paint:{'fill-color':'#FF5FA2','fill-opacity':['case',['get','sel'],0.55,0.38]}});
  map.addLayer({id:'zl',type:'line',source:'zones',paint:{'line-color':['case',['get','sel'],'#FF8CC0','#FF5FA2'],'line-width':['case',['get','sel'],2.5,1.5]}});
  map.addLayer({id:'route',type:'line',source:'route',layout:{'line-cap':'round'},paint:{'line-color':'#FF5FA2','line-width':3.5,'line-dasharray':[0.2,2.2]}});
  map.addLayer({id:'t1',type:'circle',source:'targets',paint:{'circle-radius':['case',['get','sel'],10,8],'circle-color':'rgba(10,11,13,0.85)','circle-stroke-color':'#fff','circle-stroke-width':2.5}});
  map.addLayer({id:'t2',type:'circle',source:'targets',paint:{'circle-radius':3,'circle-color':['case',['get','sel'],'#FF5FA2','#fff']}});
  map.addLayer({id:'obs',type:'circle',source:'obs',paint:{'circle-radius':5,'circle-color':'#FFB020','circle-stroke-color':'#0A0B0D','circle-stroke-width':1.5}});
  map.addLayer({id:'me',type:'circle',source:'me',paint:{'circle-radius':8,'circle-color':'#FF5FA2','circle-stroke-color':'#0A0B0D','circle-stroke-width':3}});
  ready=true; if(pending) apply(pending); send({type:'ready'});
});
function apply(s){
  map.getSource('zones').setData(fc(s.zones.map(z=>({type:'Feature',properties:{id:z.id,sel:z.sel},geometry:{type:'Polygon',coordinates:[ring(z.center,z.radius)]}}))));
  map.getSource('targets').setData(fc(s.zones.map(z=>pt(z.center,{id:z.id,sel:z.sel}))));
  map.getSource('me').setData(fc(s.me?[pt(s.me)]:[]));
  map.getSource('acc').setData(fc(s.me?[{type:'Feature',properties:{},geometry:{type:'Polygon',coordinates:[ring(s.me,Math.max(5,s.acc||10),40)]}}]:[]));
  map.getSource('route').setData(fc(s.route?[{type:'Feature',properties:{},geometry:{type:'LineString',coordinates:s.route.map(c=>[c.longitude,c.latitude])}}]:[]));
  map.getSource('obs').setData(fc((s.obs||[]).map(o=>pt({latitude:o.lat,longitude:o.lng}))));
}
map.on('click', e => {
  const f = map.queryRenderedFeatures(e.point,{layers:['zf','t1']})[0];
  send({type:'press', latitude:e.lngLat.lat, longitude:e.lngLat.lng, zoneId: f ? f.properties.id : null});
});
map.on('dragstart', () => send({type:'drag'}));
function onMsg(ev){ let m; try{ m=JSON.parse(ev.data); }catch(e){ return; }
  if (m.type==='state'){ if(ready) apply(m); else pending=m; }
  else if (m.type==='camera'){ map.easeTo({center:[m.center.longitude,m.center.latitude], ...(m.zoom!=null&&{zoom:m.zoom}), duration:m.duration||600}); }
  else if (m.type==='fit'){ const b=new maplibregl.LngLatBounds(); m.coords.forEach(c=>b.extend([c.longitude,c.latitude])); map.fitBounds(b,{padding:m.padding||80,maxZoom:17,duration:900}); }
}
window.addEventListener('message', onMsg); document.addEventListener('message', onMsg);
</script></body></html>`;
