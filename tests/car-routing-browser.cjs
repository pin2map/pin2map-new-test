"use strict";
/* Isolated Chromium/WebKit contract for the actual preview routing UI.
 * No external routing network needed: provider HTTP is intercepted with
 * correctly shaped OSRM data. Tested project exists only in this browser context.
 */
const assert=require("node:assert/strict");
const {chromium,webkit}=require("playwright");
const URL_BASE=process.env.PIN2MAP_ROUTING_URL||"http://127.0.0.1:8765/";
(async()=>{
for(const [engineName,engine] of [["Chromium",chromium],["WebKit",webkit]]){
 const browser=await engine.launch({headless:true});
 try{
  for(const viewport of [{width:390,height:844},{width:1280,height:800}]){
   const mobile=viewport.width<500;
   const ctx=await browser.newContext({viewport,isMobile:mobile,hasTouch:mobile,serviceWorkers:"block"});
   const page=await ctx.newPage(),errors=[];page.on("pageerror",e=>errors.push(e.stack||e.message));
   await page.addInitScript(()=>{
    navigator.geolocation.getCurrentPosition=(success,error)=>window.testRouteGps
     ?success({coords:{latitude:48.3984,longitude:9.9916}}):error({code:1});
   });
   const base=URL_BASE.endsWith("/")?URL_BASE:URL_BASE+"/";
   const routeRequests=[],shapeRequests=[];
   let ferryFixture=false;
   // Map-created fixture pins may trigger an address lookup. Keep the
   // isolated routing contract independent of the geocoder's availability.
   await page.route("https://nominatim.openstreetmap.org/reverse?**",route=>
    route.fulfill({status:200,json:{address:{}},headers:{"Access-Control-Allow-Origin":"*"}}));
   await page.route(/router\.project-osrm\.org\/route\/v1\/driving\//,async route=>{
    const url=new URL(route.request().url());
    const coords=decodeURIComponent(url.pathname.split("/driving/").at(-1)).split(";").map(s=>s.split(",").map(Number));
    routeRequests.push(coords);
    if(coords.length>2)shapeRequests.push({coords,stops:url.searchParams.get("waypoints")});
    const response={distance:24000,duration:1800,geometry:{type:"LineString",coordinates:coords}};
    if(ferryFixture){
     const [from,to]=coords;
     const at=fraction=>from.map((coord,i)=>coord+(to[i]-coord)*fraction);
     const path=[from,at(.35),at(.65),to];
     response.duration=12600;
     response.geometry.coordinates=path;
     response.legs=[{steps:["driving","ferry","driving"].map((mode,i)=>({
      mode,name:mode==="ferry"?"Testfähre":"",duration:mode==="ferry"?5400:3600,distance:8000,
      geometry:{type:"LineString",coordinates:path.slice(i,i+2)}
     }))}];
    }
    const body={code:"Ok",routes:[response]};
    await route.fulfill({status:200,contentType:"application/json",headers:{"Access-Control-Allow-Origin":"*"},body:JSON.stringify(body)});
   });
   await page.goto(base,{waitUntil:"domcontentloaded"});
   await page.waitForSelector(".pin-zoom-buttons",{timeout:20000});
   await page.evaluate(async()=>{
     const Store=window.Pin2MapIndexedDBProjectStore;
     const store=await Store.open();
     const project=window.Pin2MapProjectModel.defaultProject();
     project.viewport={lat:48.5,lng:10.3,zoom:6};
     project.pins=[
      {id:"p-s",name:"Stuttgart",layerId:"private",lat:48.7758,lng:9.1829,note:"",url:""},
      {id:"p-w",name:"Ulm",layerId:"private",lat:48.3984,lng:9.9916,note:"Donautest",url:""},
      {id:"p-t",name:"München",layerId:"private",lat:48.1372,lng:11.5755,note:"",url:""}
     ];
     await store.saveProject(project);store.close();
   });
   await page.reload({waitUntil:"domcontentloaded"});
   await page.waitForFunction(()=>document.querySelectorAll(".leaflet-marker-icon.pin-icon").length===3,null,{timeout:20000});
   // The established app deliberately zooms a colliding label group on
   // the first tap; honor that user interaction instead of calling UI internals.
   const markerAt=index=>page.locator(".leaflet-marker-icon.pin-icon").nth(index);
   async function openPin(index,name){
    for(let attempt=0;attempt<5;attempt++){
     const marker=markerAt(index);
     const onScreen=await marker.evaluate(element=>{
      const {x,y,width,height}=element.getBoundingClientRect();
      return x+width/2>=0&&x+width/2<innerWidth&&y+height/2>=0&&y+height/2<innerHeight;
     });
     if(!onScreen){
      await page.getByRole("button",{name:"Verkleinern",exact:true}).click();
      continue;
     }
     const menu=page.locator(".pin-overlap-chooser");
     const choice=menu.locator(".pin-overlap-choice").filter({hasText:name});
     if(await menu.isVisible()&&await choice.count())await choice.first().click();
     else{
      // Pin order in the DOM is independent of stacking order. A click on
      // the front pin at this point opens the real overlap chooser in WebKit.
      const overlap=await markerAt(index).evaluate(marker=>{
       const {left,top,width,height}=marker.getBoundingClientRect();
       const x=left+width/2,y=top+height/2;
       const front=document.elementFromPoint(x,y)?.closest(".leaflet-marker-icon.pin-icon");
       return front&&front!==marker?{x,y}:null;
      });
      if(overlap)await page.mouse.click(overlap.x,overlap.y);
      else await markerAt(index).click();
     }
     if(await page.locator("#pinPanel").isVisible()&&await page.locator("#pinName").inputValue()===name)return;
     await page.waitForTimeout(120);
    }
    throw new Error("Cannot select expected "+name+" through real marker UX");
   }
   const normalPins=await page.locator("#map .pin-icon .pin-marker").evaluateAll(nodes=>nodes.map(n=>n.innerHTML));
   const rolePins=kind=>page.locator('#map .pin-icon .pin-marker[data-route-role="'+kind+'"]');
   async function assertRolePins(){
    assert.equal(await page.locator("#map .p2m-route-role-holder").count(),0,"No extra routing markers");
    assert.equal(await page.locator("#map .pin-icon").count(),3,"Only original pin marker handles");
    for(const [kind,color] of [["start","#289D54"],["target","#ED3434"],["waypoint","#EFC63E"]]){
     assert.equal(await rolePins(kind).count(),1);
     assert.equal(await rolePins(kind).locator(".pin-status-segments").count(),0);
     assert.equal(await rolePins(kind).locator(".pin-marker-shape > path").first().getAttribute("fill"),color);
     // Measure visibility and dimensions in one frame. A deferred Leaflet fit
     // can hide the marker between separate visibility and bounding-box calls.
     await page.waitForFunction(role=>{
      const shape=document.querySelector('.pin-marker[data-route-role="'+role+'"] .pin-marker-shape');
      if(!shape||getComputedStyle(shape).visibility!=="visible")return false;
      const {width,height}=shape.getBoundingClientRect();
      return Math.abs(width-30)<1&&Math.abs(height-40)<1;
     },kind,{timeout:5000});
    }
    assert.equal(await rolePins("start").locator('[data-route-icon="arrow-up-right"][stroke="#fff"]').count(),1);
    assert.equal(await rolePins("target").locator('[data-route-icon="goal"][stroke="#fff"]').count(),1);
    assert.equal(await rolePins("waypoint").locator('text[fill="#fff"]').textContent(),"1");
   }
   async function assertButton(id,active,color,ink){
    const button=page.locator("#"+id);
    assert.equal(await button.getAttribute("aria-pressed"),String(active));
    const style=await button.evaluate(el=>{
     const s=getComputedStyle(el);
     return {bg:s.backgroundColor,border:s.borderTopColor,ink:getComputedStyle(el.querySelector("svg")).stroke};
    });
    assert.equal(style.border,color,id+" border");
    assert.equal(style.bg,active?color:"rgb(245, 246, 248)",id+" background");
    if(active)assert.equal(style.ink,ink,id+" icon");
   }
   const choiceDialog=page.locator("#quickMapRouteTarget");
   async function openRoutingTools(){
    if(!await page.locator("#pinRoutingTools").isVisible())
      await page.locator("#pinRoutingToolsButton").click();
   }
   async function setRole(id){
    await openRoutingTools();
    await page.locator("#"+id).click({timeout:8000}).catch(async error=>{
     console.error("Routing control geometry",id,await page.evaluate(id=>
      ["pinPanel","pinRoutingTools",id].map(key=>{
       const el=document.getElementById(key);
       return {key,rect:el.getBoundingClientRect().toJSON(),top:el.scrollTop,left:el.scrollLeft,
        height:el.clientHeight,scrollHeight:el.scrollHeight};
      }),id));
     throw error;
    });
    assert.equal(await choiceDialog.isVisible(),false,id+" acts directly");
    if(id==="pinRouteWaypoint"){
     assert.equal(await page.locator("#pinPanel").isHidden(),true);
     return;
    }
    if(await page.locator("#carRoutePanel").isVisible()){
     assert.equal(await page.locator("#pinPanel").isHidden(),true,
       "Opening the main route panel dismisses the Pin dialog and its tools");
    }else{
     assert.equal(await page.locator("#pinRoutingTools").isVisible(),true);
     await page.locator("#closePin").click();
    }
   }
   await openPin(0,"Stuttgart");
   await openRoutingTools();
   await page.locator("#pinRouteChooseStart").click();
   await choiceDialog.getByRole("heading",{name:"Start festlegen",exact:true}).waitFor();
   assert.equal(await page.locator("#quickMapRouteCurrentPin").isHidden(),true);
   assert.equal(await page.locator("#quickMapRouteRemoveEndpoint").isHidden(),true);
   assert.equal(await page.locator("#quickMapRouteLocation").isHidden(),true);
   await choiceDialog.getByRole("searchbox",{name:"Start-Pin suchen"}).fill("Donautest");
   await choiceDialog.getByRole("button",{name:"Ulm",exact:true}).click();
   await choiceDialog.waitFor({state:"hidden"});
   await page.locator("#carRoutePanel").waitFor();
   assert.equal(await page.locator("#pinPanel").isHidden(),true);
   await page.locator("#routeLegs .car-route-leg").first().waitFor();
   assert.equal(await markerAt(1).locator('[data-route-role="start"]').count(),1);
   await page.locator("#routeNavigate").click();
   const prep=page.getByRole("dialog",{name:"Navigation vorbereiten"});
   await prep.waitFor();
   assert.match(await prep.innerText(),/Auto/);
   await prep.getByRole("button",{name:"Abbrechen"}).click();
   await page.locator("#settingsButton").click();
   await page.locator("#settingsRoutingTab").click();
   const percent=page.locator('[data-route-time-factor="standard"]');
   assert.equal(await percent.getAttribute("inputmode"),"numeric");
   assert.equal(await percent.inputValue(),"100");
   await percent.fill("501");
   await percent.press("Tab");
   assert.equal(await percent.inputValue(),"100");
   await percent.fill("105");
   await percent.press("Tab");
   assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem(
    "pin2map-route-time-factors:"+location.pathname)).standard),1.05);
   await percent.fill("100");
   await percent.press("Tab");
   const hideRoutingPins=page.getByRole("checkbox",{name:"Beim Routing andere Pins ausblenden"});
   await hideRoutingPins.check();
   assert.equal(await page.locator("#map .pin-icon").count(),2);
   assert.equal(await rolePins("start").count(),1);
   assert.equal(await rolePins("target").count(),1);
   await hideRoutingPins.uncheck();
   assert.equal(await page.locator("#map .pin-icon").count(),3);
   await page.locator("#settingsButton").click();
   await openPin(0,"Stuttgart");
   await setRole("pinRouteTarget");
   await openPin(1,"Ulm");
   await setRole("pinRouteStart");
   await openPin(0,"Stuttgart");
   await page.evaluate(()=>window.testRouteGps=true);
   await openRoutingTools();
   assert.equal(await page.locator("#pinRouteChooseStart svg").evaluate(icon=>getComputedStyle(icon).transform),"none");
   assert.equal(await page.locator("#pinRouteChooseTarget svg").evaluate(icon=>getComputedStyle(icon).transform),"matrix(-1, 0, 0, -1, 0, 0)");
   await page.locator("#pinRouteChooseTarget").click();
   await choiceDialog.getByRole("heading",{name:"Ziel festlegen",exact:true}).waitFor();
   await choiceDialog.getByRole("button",{name:"Aktueller Standort"}).click();
   await choiceDialog.waitFor({state:"hidden"});
   await page.locator("#carRoutePanel").waitFor();
   assert.equal(await page.locator("#pinPanel").isHidden(),true);
   assert.equal(await markerAt(1).locator('[data-route-role="target"]').count(),1);
   assert.equal(await page.locator("#map .pin-icon").count(),3,"GPS reuses the nearby saved pin");
   await openPin(0,"Stuttgart");
   await openRoutingTools();
   await page.locator("#pinRouteChooseStart").click();
   await choiceDialog.waitFor();
   await page.keyboard.press("Escape");
   await choiceDialog.waitFor({state:"hidden"});
   assert.equal(await page.locator("#pinName").inputValue(),"Stuttgart");
   assert.equal(await page.locator("#pinRouteStart").getAttribute("aria-pressed"),"true");
   await setRole("pinRouteStart");
   await openPin(1,"Ulm");
   await setRole("pinRouteTarget");
   await page.evaluate(()=>window.testRouteGps=false);
   const requestsAfterEndpointChoices=routeRequests.length;
   await openPin(0,"Stuttgart");
   await assertButton("pinRouteStart",false,"rgb(40, 157, 84)");
   await setRole("pinRouteStart");
   await openPin(0,"Stuttgart");
   const launcher=page.locator("#pinRoutingToolsButton");
   await openRoutingTools();
   await launcher.click();
   const pinRoleColor=await rolePins("start").locator("svg > path").first().evaluate(path=>getComputedStyle(path).fill);
   assert.equal(await launcher.evaluate(button=>getComputedStyle(button).backgroundColor),pinRoleColor);
   await assertButton("pinRouteStart",true,"rgb(40, 157, 84)","rgb(255, 255, 255)");
   await setRole("pinRouteStart");
   await openPin(0,"Stuttgart");
   await assertButton("pinRouteStart",false,"rgb(40, 157, 84)");
   assert.equal(await rolePins("start").count(),0);
   await setRole("pinRouteStart");
   assert.equal(await rolePins("start").count(),1,"Start role appears before target selection");
   await openPin(1,"Ulm");
   await setRole("pinRouteWaypoint");
   await openPin(1,"Ulm");
   assert.equal(await page.locator("#pinRouteWaypoint").getAttribute("data-pin-icon"),"minus");
   await assertButton("pinRouteWaypoint",true,"rgb(239, 198, 62)","rgb(13, 35, 58)");
   await setRole("pinRouteWaypoint");
   await openPin(1,"Ulm");
   assert.equal(await page.locator("#pinRouteWaypoint").getAttribute("data-pin-icon"),"plus");
   await assertButton("pinRouteWaypoint",false,"rgb(239, 198, 62)");
   assert.equal(await rolePins("waypoint").count(),0);
   await setRole("pinRouteWaypoint");
   await openPin(2,"München");
   await setRole("pinRouteTarget");
   await page.locator("#carRoutePanel").waitFor({state:"visible",timeout:20000});
   assert.equal(await page.locator("#pinPanel").isHidden(),true);
   await page.waitForFunction(()=>document.querySelectorAll("#routeLegs .car-route-leg").length===2,null,{timeout:20000});
   async function assertRouteFits(){
    await page.waitForFunction(()=>{
     const obstacles=[...document.querySelectorAll(".topbar,#carRoutePanel,#routePanelToggle,#app > button,#map .leaflet-control")]
      .filter(el=>el.getClientRects().length).map(el=>el.getBoundingClientRect());
     const lines=[...document.querySelectorAll('#map path[stroke="#ff3930"],#map path[stroke="#1987f5"]')];
     const boxes=lines.map(line=>line.getBoundingClientRect());
     const centerX=(Math.min(...boxes.map(box=>box.left))+Math.max(...boxes.map(box=>box.right)))/2;
     return lines.length===2&&Math.abs(centerX-innerWidth/2)<=2&&lines.every(line=>{
      const box=line.getBoundingClientRect();
      return box.left>=0&&box.right<=innerWidth&&box.top>=0&&box.bottom<=innerHeight&&
       obstacles.every(rect=>box.right<=rect.left||box.left>=rect.right||box.bottom<=rect.top||box.top>=rect.bottom);
     });
    },null,{timeout:5000}).catch(async error=>{
     console.error("Route fit diagnostic",await page.evaluate(()=>[...document.querySelectorAll(
      '.topbar,#carRoutePanel,#routePanelToggle,#app > button,#map .leaflet-control,#map path[stroke="#ff3930"],#map path[stroke="#1987f5"]'
     )].filter(el=>el.getClientRects().length).map(el=>{
      const {left,top,right,bottom}=el.getBoundingClientRect();return [el.id||el.getAttribute("class"),left,top,right,bottom];
     })));
     throw error;
    });
   }
   await assertRouteFits();
   const firstRoad=page.locator('#map path[stroke="#ff3930"]');
   const roadBox=()=>firstRoad.evaluate(line=>{
    const rect=line.getBoundingClientRect();return {center:(rect.left+rect.right)/2,width:rect.width};
   });
   const whole=await roadBox();
   await page.locator("#routeLegs button").first().click();
   assert.equal(await page.locator("#routeLegs button.car-route-selected-leg").count(),1);
   const stage=await roadBox();
   assert.ok(Math.abs(stage.center-viewport.width/2)<=2&&stage.width>=whole.width-1&&
    (Math.abs(stage.center-whole.center)>2||stage.width>whole.width+2),
    "Stage fit centers the selected geometry even when Leaflet uses the same integer zoom");
   const hideRoute=page.locator("#carRoutePanel").getByRole("button",{name:"Routingdialog ausblenden"});
   assert.equal(await hideRoute.evaluate(node=>node===node.parentElement.lastElementChild),true);
   await hideRoute.click();
   assert.equal(await page.locator("#carRoutePanel").isHidden(),true);
   await page.getByRole("button",{name:"Alle sichtbaren Pins anzeigen"}).click();
   await page.locator("#routePanelToggle").click();
   await assertRouteFits();
   await assertRolePins();
   if(process.env.PIN2MAP_TRACK_ARTIFACTS)await page.screenshot({
    path:require("node:path").join(process.env.PIN2MAP_TRACK_ARTIFACTS,engineName+"-routing-"+viewport.width+".png")
   });
   assert.equal(routeRequests.length-requestsAfterEndpointChoices,2,"Real provider adapter must request each hard pin leg");
   assert.match(await page.locator("#routeSummary").textContent(),/48 km/);
   assert.match(await page.locator("#routeSummary").textContent(),/1 h/);
   assert.equal(await page.locator("#map .p2m-route-time").count(),2);
   assert.equal(await page.locator("#map .p2m-route-time").last().textContent(),"1");
   const beforeTimeProfile=routeRequests.length;
   const pathPositions=()=>page.locator('#map path[stroke="#ff3930"],#map path[stroke="#1987f5"]')
    .evaluateAll(lines=>lines.map(line=>{const {x,y,width,height}=line.getBoundingClientRect();return [x,y,width,height];}));
   const beforeMenu=await pathPositions();
   assert.equal(await page.locator('#routeTimes [data-pin-icon="circle-slash-2"]').count(),1);
   await page.locator("#routeTimes").click();
   await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
   assert.deepEqual(await pathPositions(),beforeMenu,"Transient time menu does not refit the route");
   await page.locator('[data-time-profile="quick"]').click();
   assert.equal(await page.locator('#routeTimes [data-pin-icon="gauge"]').count(),1);
   assert.match(await page.locator("#routeSummary").textContent(),/57 min/);
   assert.equal(await page.locator("#map .p2m-route-time").count(),1);
   assert.equal(routeRequests.length,beforeTimeProfile,"Time profile sends no routing request");
   assert.match(await page.locator("#routeLegs").textContent(),/Stuttgart → Ulm/);
   assert.match(await page.locator("#routeLegs").textContent(),/Ulm → München/);
   const routeLines=await page.locator("#map path.leaflet-interactive").evaluateAll(
    nodes=>nodes.filter(n=>["#ff3930","#1987f5"].includes(n.getAttribute("stroke"))).map(n=>n.getAttribute("stroke")));
   assert.ok(routeLines.includes("#ff3930")&&routeLines.includes("#1987f5"),"Distinct original route-leg colors");
   const panel=await page.locator("#carRoutePanel").evaluate(el=>{
    const r=el.getBoundingClientRect(),css=getComputedStyle(el);
    return{x:r.x,y:r.y,w:r.width,h:r.height,position:css.position,vw:innerWidth,vh:innerHeight};
   });
   assert.equal(panel.position,"fixed");
   assert.ok(panel.x>=0&&panel.x+panel.w<=panel.vw+1&&panel.y>=0&&panel.y+panel.h<=panel.vh+1,JSON.stringify(panel));
   assert.ok(Math.abs(panel.h-(mobile?290:300))<=2,JSON.stringify(panel));
   const controls=await page.evaluate(()=>{
    const box=id=>document.querySelector(id).getBoundingClientRect();
    return {routeBottom:box("#carRoutePanel").bottom,zoomBottom:box(".pin-zoom-buttons").bottom,
     toggleTop:box("#routePanelToggle").top,basemapBottom:box("#basemapButton").bottom,
     toggleRight:box("#routePanelToggle").right,basemapRight:box("#basemapButton").right};
   });
   assert.ok(Math.abs(controls.routeBottom-controls.zoomBottom)<2,JSON.stringify(controls));
   assert.ok(controls.toggleTop>controls.basemapBottom&&Math.abs(controls.toggleRight-controls.basemapRight)<2);
   const toggleBg=()=>page.locator("#routePanelToggle").evaluate(el=>getComputedStyle(el).backgroundColor);
   assert.equal(await toggleBg(),"rgb(23, 100, 191)");
   const sizes=await page.locator("#carRoutePanel .car-route-round:visible:not(#transitDb,#transitSearch)").evaluateAll(buttons=>
    buttons.map(button=>{const box=button.getBoundingClientRect();return [box.width,box.height];}));
   assert.ok(sizes.every(([w,h])=>w===h&&w===sizes[0][0]),JSON.stringify(sizes));
   await page.locator("#routeWaypoints").click();
   assert.deepEqual(await page.locator("#routeWaypointMenu button").allTextContents(),
    ["Alle Pins aktivieren","Reihenfolge wie erstellt","Reihenfolge optimieren"]);
   await page.keyboard.press("Escape");
   assert.equal(await page.locator("#routeWaypointMenu").isHidden(),true);
   const legsBeforeCancel=await page.locator("#routeLegs .car-route-leg").count();
   page.once("dialog",dialog=>dialog.dismiss());
   await page.locator("#routeEnd").click();
   assert.equal(await page.locator("#routeLegs .car-route-leg").count(),legsBeforeCancel);
   await page.locator("#routePanelToggle").click();
   assert.equal(await page.locator("#carRoutePanel").isVisible(),false);
   assert.equal(await page.locator("#routePanelToggle").isVisible(),true);
   assert.equal(await toggleBg(),"rgb(201, 47, 57)");
   await assertRouteFits();
   await page.locator("#routePanelToggle").click();
   assert.equal(await page.locator("#carRoutePanel").isVisible(),true);
   await assertRouteFits();
   await page.locator("#routeReverse").click();
   await page.waitForFunction(()=>document.querySelectorAll("#routeLegs .car-route-leg").length===2,null,{timeout:12000});
   assert.match(await page.locator("#routeLegs").textContent(),/München → Ulm/);
   await assertRolePins();
   assert.equal(await markerAt(2).locator('[data-route-role="start"]').count(),1);
   assert.equal(await markerAt(0).locator('[data-route-role="target"]').count(),1);
   await page.locator("#routeSettings").click();
   assert.equal(await page.locator("#routeProfileMenu").isVisible(),true);
   assert.deepEqual(await page.locator("#routeProfileMenu button").allTextContents(),
    ["Autobahn bevorzugt","Landstraße zügig","Keine Autobahnen","Motorrad"]);
   assert.equal(await page.locator("#routeSettings .car-route-motorway").count(),1);
   // An open popup must not obscure its own toggle, including on iPhone WebKit.
   const menus=await page.evaluate(()=>{
     const button=document.getElementById("routeSettings").getBoundingClientRect();
     const menu=document.getElementById("routeProfileMenu").getBoundingClientRect();
     return{buttonTop:button.top,menuBottom:menu.bottom};
   });
   assert.ok(menus.menuBottom<=menus.buttonTop,JSON.stringify(menus));
   await page.locator("#routeSettings").click();
   await page.locator("#routeTolls").click();
   assert.equal(await page.locator("#routeTolls").getAttribute("aria-pressed"),"true");
   assert.equal(await page.locator("#routeTolls").evaluate(el=>getComputedStyle(el,"::after").backgroundColor),"rgb(207, 38, 52)");
   await page.locator("#routeTolls").click();
   if(!mobile){
    // Replace the intercepted mouseup with the same native dialog path a real click uses.
    await page.mouse.move(100,160);
    await page.mouse.down();
    await page.mouse.move(120,170);
    await page.waitForFunction(()=>document.body.classList.contains("leaflet-dragging"));
    page.once("dialog",dialog=>dialog.accept());
    await page.locator("#routeEnd").evaluate(button=>button.click());
    assert.equal(await page.evaluate(()=>document.body.classList.contains("leaflet-dragging")),false);
    const position=await page.locator("#map .leaflet-map-pane").evaluate(pane=>pane.style.transform);
    await page.mouse.move(150,190);
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(resolve)));
    assert.equal(await page.locator("#map .leaflet-map-pane").evaluate(pane=>pane.style.transform),position);
    await page.mouse.up();
   }else{
    page.once("dialog",dialog=>dialog.accept());
    await page.locator("#routeEnd").click();
   }
   assert.equal(await page.locator("#carRoutePanel").isVisible(),false);
   assert.equal(await page.locator("#routePanelToggle").isVisible(),false);
   assert.equal(await page.locator("#map .pin-icon [data-route-role]").count(),0);
   assert.equal(await page.locator("#map .pin-icon .pin-status-segments").count(),3);
   assert.deepEqual(await page.locator("#map .pin-icon .pin-marker").evaluateAll(nodes=>nodes.map(n=>n.innerHTML)),normalPins);
   // A roundtrip uses one real endpoint pin plus two numbered waypoints.
   await openPin(0,"Stuttgart");
   await setRole("pinRouteStart");
   await openPin(1,"Ulm");
   await setRole("pinRouteWaypoint");
   await openPin(2,"München");
   await setRole("pinRouteWaypoint");
   await openPin(0,"Stuttgart");
   await setRole("pinRouteTarget");
   await page.waitForFunction(()=>document.querySelectorAll("#routeLegs .car-route-leg").length===3,null,{timeout:20000});
   assert.equal(await rolePins("roundtrip").count(),1);
   await page.locator("#routeWaypoints").click();
   await page.locator("#routeOptimize").click();
   assert.equal(await page.locator('#routeWaypoints [data-pin-icon="graph-ring"]').count(),1);
   await page.locator("#routeWaypoints").click();
   await page.locator("#routeFixed").click();
   assert.equal(await page.locator('#routeWaypoints [data-pin-icon="graph-star"]').count(),1);
   await page.waitForFunction(()=>document.querySelectorAll("#routeLegs .car-route-leg").length===3);
   assert.equal(await rolePins("start").count()+await rolePins("target").count(),0);
   assert.equal(await rolePins("roundtrip").locator('path[fill="#289D54"]').count(),1);
   assert.equal(await rolePins("roundtrip").locator('path[fill="#ED3434"]').count(),1);
   assert.equal(await rolePins("roundtrip").locator('[data-route-icon="flag"][stroke="#fff"]').count(),1);
   assert.equal(await page.locator("#map .p2m-route-role-holder").count(),0);
   assert.equal(await page.locator("#map .pin-icon").count(),3);
   assert.equal(await markerAt(1).locator('[data-route-role="waypoint"] text').textContent(),"1");
   assert.equal(await markerAt(2).locator('[data-route-role="waypoint"] text').textContent(),"2");
   await page.locator("#routeReverse").click();
   await page.waitForFunction(()=>document.querySelectorAll("#routeLegs .car-route-leg").length===3,null,{timeout:20000});
   assert.equal(await markerAt(1).locator('[data-route-role="waypoint"] text').textContent(),"2");
   assert.equal(await markerAt(2).locator('[data-route-role="waypoint"] text').textContent(),"1");
   assert.equal(await rolePins("roundtrip").count(),1);
   // The route panel can cover the endpoint. Collapse it through its own control.
   await page.locator("#routePanelToggle").click();
   await openPin(0,"Stuttgart");
   const roundtripColors=await rolePins("roundtrip").locator("svg > path[fill]:not([fill=none])").evaluateAll(paths=>
    paths.slice(0,2).reverse().map(path=>getComputedStyle(path).fill));
   const splitBackground=await launcher.evaluate(button=>getComputedStyle(button).backgroundImage);
   assert.equal(splitBackground,"linear-gradient(90deg, "+roundtripColors[0]+" 50%, "+roundtripColors[1]+" 50%)");
   await openRoutingTools();
   assert.equal(await launcher.evaluate(button=>getComputedStyle(button).backgroundImage),"none");
   await assertButton("pinRouteStart",true,"rgb(40, 157, 84)","rgb(255, 255, 255)");
   await assertButton("pinRouteTarget",true,"rgb(237, 52, 52)","rgb(255, 255, 255)");
   await setRole("pinRouteStart");
   await openPin(0,"Stuttgart");
   await assertButton("pinRouteStart",false,"rgb(40, 157, 84)");
   await assertButton("pinRouteTarget",true,"rgb(237, 52, 52)","rgb(255, 255, 255)");
   assert.equal(await rolePins("target").count(),1);
   assert.equal(await rolePins("waypoint").count(),2);
   assert.equal(await page.locator("#routePanelToggle").isVisible(),false);
   await setRole("pinRouteStart");
   await page.waitForFunction(()=>document.querySelectorAll("#routeLegs .car-route-leg").length===3);
   await openPin(0,"Stuttgart");
   await setRole("pinRouteTarget");
   await openPin(0,"Stuttgart");
   await assertButton("pinRouteTarget",false,"rgb(237, 52, 52)");
   await assertButton("pinRouteStart",true,"rgb(40, 157, 84)","rgb(255, 255, 255)");
   assert.equal(await rolePins("start").count(),1);
   assert.equal(await rolePins("waypoint").count(),2);
   assert.equal(await page.locator("#routePanelToggle").isVisible(),false);
   await setRole("pinRouteTarget");
   await page.waitForFunction(()=>document.querySelectorAll("#routeLegs .car-route-leg").length===3);
   assert.equal(await page.locator("#carRoutePanel").isVisible(),true);
   assert.equal(await page.locator("#pinPanel").isHidden(),true);
   page.once("dialog",dialog=>dialog.accept());
   await page.locator("#routeEnd").click();
   assert.deepEqual(await page.locator("#map .pin-icon .pin-marker").evaluateAll(nodes=>nodes.map(n=>n.innerHTML)),normalPins);
   // Target alone toggles and closes the pin dialog before any route exists.
   await openPin(2,"München");
   await setRole("pinRouteTarget");
   await openPin(2,"München");
   await assertButton("pinRouteTarget",true,"rgb(237, 52, 52)","rgb(255, 255, 255)");
   await setRole("pinRouteTarget");
   await openPin(2,"München");
   await assertButton("pinRouteTarget",false,"rgb(237, 52, 52)");
   assert.equal(await rolePins("target").count(),0);
   await page.locator("#closePin").click();
   // Soft flag is not a pin. It exists independently of the now-ended route.
   // The first background tap closes an already open pin/overlay menu by design.
   // A subsequent real map-surface tap opens the independent action chooser.
   // Pin gesture handling intentionally suppresses background taps for 600ms.
   await page.waitForTimeout(700);
   const mapSurface=page.locator("#map");
   const chooser=page.locator("#mapActionChooser");
   await mapSurface.click({position:{x:100,y:120}});
   if(!(await chooser.isVisible()))await mapSurface.click({position:{x:100,y:120}});
   await chooser.waitFor({state:"visible",timeout:3000});
   await page.locator('#mapActionChooser button[aria-label="Richtungsflagge setzen"]').click();
   await page.waitForFunction(()=>document.querySelectorAll("#map .p2m-route-guide-holder").length===1);
   assert.equal(await page.locator("#map .pin-icon").count(),3);
   // Saving is debounced; prove the guide reached IndexedDB before reload.
   // Playwright waitForFunction polls synchronously; an async predicate itself
   // is truthy before its IndexedDB promise resolves. Poll from Node instead.
   let savedGuide;
   for(let attempt=0;attempt<60;attempt++){
     const stored=await page.evaluate(async()=>{
       const store=await window.Pin2MapIndexedDBProjectStore.open();
       try{return (await store.loadProject())?.routeGuideOptions?.["car:fast:0:standard:0"]?.[0];}
       finally{store.close();}
     });
     if(stored){savedGuide=stored;break;}
     await page.waitForTimeout(100);
   }
   assert.ok(savedGuide?.radiusMeters>=350&&savedGuide.radiusMeters<=80000,"Direction flag persists its placement radius");
   await page.reload({waitUntil:"domcontentloaded"});
   await page.waitForFunction(()=>document.querySelectorAll("#map .p2m-route-guide-holder").length===1,null,{timeout:20000});
   assert.equal(await page.locator('.p2m-route-guide-pin > path[fill="#fff"][stroke="#8a9aaa"]').count(),1);
   assert.equal(await page.locator('.p2m-route-guide-pin [data-route-icon="flag-triangle-right"]').count(),1);
   // Set a repeatable geographic corridor for the browser transport fixture.
   await page.evaluate(async()=>{
    const store=await window.Pin2MapIndexedDBProjectStore.open();
    try{
     const project=await store.loadProject();
     project.viewport={lat:48.5,lng:10.3,zoom:6};
     Object.assign(project.routeGuideOptions["car:fast:0:standard:0"][0],{lat:48.90,lng:10.30,radiusMeters:8000});
     await store.saveProject(project);
    }finally{store.close();}
   });
   await page.reload({waitUntil:"domcontentloaded"});
   await page.locator(".leaflet-marker-icon.pin-icon").nth(2).waitFor({state:"attached"});
   await openPin(0,"Stuttgart");
   await setRole("pinRouteStart");
   await openPin(2,"München");
   await setRole("pinRouteTarget");
   await page.waitForFunction(()=>document.querySelectorAll("#routeLegs .car-route-leg").length===1);
   assert.equal(shapeRequests.length,4);
   assert.ok(shapeRequests.every(({coords,stops})=>coords.length===4&&stops==="0;3"&&
    (coords[1][0]!==10.30||coords[1][1]!==48.90)));
   assert.equal(await rolePins("waypoint").count(),0);
   assert.match(await page.locator("#routeLegs").textContent(),/Stuttgart → München/);
   const cycleRequests=[];
   const encode=locations=>{
    let lat=0,lng=0,shape="";
    const part=delta=>{
     let value=delta<0?-2*delta-1:2*delta;
     while(value>=32){shape+=String.fromCharCode((value%32)+95);value=Math.floor(value/32);}
     shape+=String.fromCharCode(value+63);
    };
    for(const point of locations){
     const y=Math.round(point.lat*1e6),x=Math.round(point.lon*1e6);
     part(y-lat);part(x-lng);lat=y;lng=x;
    }
    return shape;
   };
   let activeFailure=false;
   await page.route(/valhalla1\.openstreetmap\.de\/(?:route|trace_attributes)$/,async entry=>{
    const payload=entry.request().postDataJSON();
    const isRoute=new URL(entry.request().url()).pathname==="/route";
    if(isRoute)cycleRequests.push(payload);
    if(isRoute&&activeFailure)return entry.fulfill({status:400,json:{error:"No route"},
     headers:{"Access-Control-Allow-Origin":"*"}});
    const trip=(locations,length,time)=>({summary:{length,time},legs:[{shape:encode(locations),maneuvers:[]}]});
    const [first,last]=[payload.locations?.[0],payload.locations?.at(-1)];
    const alternate=isRoute&&payload.alternates&&{trip:trip([first,
     {lat:(first.lat+last.lat)/2-.18,lon:(first.lon+last.lon)/2},last],28,2600)};
    const body=isRoute?{trip:trip(payload.locations,24,2400),alternates:alternate?[alternate]:[]}:
     {edges:[{use:"road",road_class:"primary",lane_count:4,length:24,mean_elevation:300,weighted_grade:.2}]};
    await entry.fulfill({json:body,headers:{"Access-Control-Allow-Origin":"*"}});
   });
   await page.getByRole("button",{name:"Fahrrad",exact:true}).click();
   await page.waitForFunction(()=>document.querySelectorAll("#routeLegs .car-route-leg").length===1);
   assert.equal(await page.getByRole("button",{name:"Fahrrad",exact:true}).getAttribute("aria-pressed"),"true");
   assert.equal(await page.locator("#routeModeIcon").getAttribute("data-pin-icon"),"bike");
   assert.equal(await page.locator("#routeTolls").isDisabled(),false);
   assert.equal(await page.locator("#routeTolls").getAttribute("data-pin-icon"),"route");
   assert.equal(cycleRequests.length,1);
   assert.ok(cycleRequests.every(request=>request.costing==="bicycle"));
   assert.equal(await page.locator(".p2m-route-guide-holder").count(),0);
   const variants=page.locator("#routeVariants button");
   assert.ok(await variants.count()>=2);
   assert.match(await variants.first().textContent(),/48 Hm/);
   assert.equal(await variants.first().isVisible(),false);
   await page.locator("#map path.p2m-route-variant-0").waitFor();
   assert.equal(await page.locator("#map path.p2m-route-variant-1").count(),0);
   await page.locator("#routeTolls").click();
   await variants.nth(1).click();
   await page.locator("#map path.p2m-route-variant-1").waitFor();
   assert.equal(await page.locator("#map path.p2m-route-variant-0").count(),0);
   assert.equal(await variants.nth(1).getAttribute("aria-pressed"),"true");
   assert.equal(cycleRequests.length,1,"alternative selection uses already returned routes");
   await page.locator("#routeSettings").click();
   await page.getByRole("button",{name:"Gravel",exact:true}).click();
   await page.waitForFunction(()=>document.querySelectorAll("#routeLegs .car-route-leg").length===1);
   assert.equal(cycleRequests.at(-1).costing_options.bicycle.bicycle_type,"Cross");
   assert.equal(await page.locator("#routeSettings .route-icon-yellow").count(),1);

   assert.equal(await rolePins("waypoint").count(),0);
   cycleRequests.length=0;
   await page.getByRole("button",{name:"Zu Fuß",exact:true}).click();
   await page.waitForFunction(()=>document.querySelectorAll("#routeLegs .car-route-leg").length===1);
   assert.equal(await page.getByRole("button",{name:"Zu Fuß",exact:true}).getAttribute("aria-pressed"),"true");
   assert.equal(await page.locator("#routeModeIcon").getAttribute("data-pin-icon"),"footprints");
   assert.equal(await page.locator("#routeTimes").isDisabled(),true);
   assert.equal(cycleRequests.length,1);
   assert.ok(cycleRequests.every(request=>request.costing==="pedestrian"));
   assert.equal(await page.locator(".p2m-route-guide-holder").count(),0);
   assert.ok(await variants.count()>=2);
   assert.equal(await page.locator("#routeTolls").getAttribute("data-pin-icon"),"route");
   await page.locator("#routeTolls").click();
   await variants.nth(1).click();
   assert.equal(await variants.nth(1).getAttribute("aria-pressed"),"true");
   await page.locator("#routeSettings").click();
   await page.getByRole("button",{name:"Barrierearm",exact:true}).click();
   await page.waitForFunction(()=>document.querySelectorAll("#routeLegs .car-route-leg").length===1);
   assert.equal(cycleRequests.at(-1).costing_options.pedestrian.type,"wheelchair");
   assert.equal(await page.locator('#routeSettings [data-pin-icon="accessibility"]').count(),1);
   const previousRequests=cycleRequests.length;
   await page.getByRole("button",{name:"Fahrrad",exact:true}).click();
   await page.waitForFunction(()=>document.querySelectorAll("#routeLegs .car-route-leg").length===1);
   assert.equal(cycleRequests.length,previousRequests,"returning to a profile reuses cached route requests");
   activeFailure=true;
   await page.locator("#routeSettings").click();
   await page.getByRole("button",{name:"Rennrad",exact:true}).click();
   const warning=page.locator("#routeSummary.car-route-unavailable");
   await warning.waitFor();
   assert.match(await warning.textContent(),/Keine Fahrradroute/);
   assert.equal(await warning.evaluate(node=>getComputedStyle(node).animationIterationCount),"infinite");
   activeFailure=false;

   assert.equal(await rolePins("waypoint").count(),0);
   await page.getByRole("button",{name:"Auto",exact:true}).click();
   await page.waitForFunction(()=>document.querySelectorAll("#routeLegs .car-route-leg").length===1);
   assert.equal(await warning.count(),0);

   page.once("dialog",dialog=>dialog.dismiss());
   await page.locator("#routeEnd").click();
   assert.equal(await page.locator(".p2m-route-guide-holder").count(),1);
   page.once("dialog",dialog=>dialog.accept());
   await page.locator("#routeEnd").click();
   assert.equal(await page.locator(".p2m-route-guide-holder").count(),0);
   await page.waitForFunction(()=>!document.querySelector("#carRoutePanel").getClientRects().length);
   let savedEmpty=false;
   for(let attempt=0;attempt<60&&!savedEmpty;attempt++){
    savedEmpty=await page.evaluate(async()=>{
     const store=await window.Pin2MapIndexedDBProjectStore.open();
     try{return Object.keys((await store.loadProject())?.routeGuideOptions||{}).length===0;}
     finally{store.close();}
    });
    if(!savedEmpty)await page.waitForTimeout(100);
   }
   assert.ok(savedEmpty,"Ending route removes flags from storage");
   ferryFixture=true;
   await openPin(0,"Stuttgart");
   await setRole("pinRouteStart");
   await openPin(2,"München");
   await setRole("pinRouteTarget");
   await page.waitForFunction(()=>document.querySelectorAll("#routeLegs .car-route-leg").length===3);
   const ferryRows=await page.locator("#routeLegs .car-route-leg").allTextContents();
   assert.match(ferryRows[0],/Stuttgart → Abfahrtshafen/);
   assert.match(ferryRows[1],/Fähre Testfähre.*Abfahrtshafen → Ankunftshafen.*1 h 30 min/);
   assert.match(ferryRows[2],/Ankunftshafen → München/);
   assert.equal(await page.locator('#map path.p2m-ferry-leg[stroke-dasharray="8 8"]').count(),1);
   const markers=await page.locator("#map .p2m-route-time").allTextContents();
   assert.deepEqual(markers,["","1","","1","","","1"]);
   ferryFixture=false;
   await openPin(1,"Ulm");
   await setRole("pinRouteWaypoint");
   await page.waitForFunction(()=>document.querySelectorAll("#routeLegs .car-route-leg").length===2);
   for(const [index,name,id] of [[1,"Ulm","p-w"],[0,"Stuttgart","p-s"],[2,"München","p-t"]]){
    await openPin(index,name);
    await page.locator("#movePin").click();
    const previous=routeRequests.length;
    // The compact pin dialog changes how far opening correction pans the map.
    // Pick a real free map point instead of accidentally clicking a pin label.
    const position=await page.locator("#map").evaluate((map,index)=>{
     const frame=map.getBoundingClientRect();
     for(const dx of [0,36,-36,72,-72]){
      const x=Math.round(frame.width*.33+dx),y=140+index*42;
      const hit=document.elementFromPoint(frame.left+x,frame.top+y);
      if(map.contains(hit)&&!hit.closest(".leaflet-marker-icon,.leaflet-tooltip,.leaflet-interactive,.leaflet-control"))
       return {x,y};
     }
     return null;
    },index);
    assert.ok(position,"A clear relocation target must be available");
    await page.locator("#map").click({position});
    await page.locator("#confirmMove").click();
    await page.waitForFunction(()=>document.querySelectorAll("#routeLegs .car-route-leg").length===2);
    assert.equal(routeRequests.length,previous+2,name+" move requests both new route legs");
    const oldCoords=[[9.1829,48.7758],[9.9916,48.3984],[11.5755,48.1372]][index];
    const after=routeRequests.slice(-2).flat();
    assert.ok(after.every(([lng,lat])=>Math.abs(lng-oldCoords[0])>.000002||Math.abs(lat-oldCoords[1])>.000002));
    await page.waitForFunction(async({id,after})=>{
     const store=await window.Pin2MapIndexedDBProjectStore.open();
     try{
      const pin=(await store.loadProject()).pins.find(pin=>pin.id===id);
      return after.some(([lng,lat])=>Math.abs(lng-pin.lng)<.000002&&Math.abs(lat-pin.lat)<.000002);
     }finally{store.close();}
    },{id,after});
   }
   assert.equal(await page.locator("#carRoutePanel").isHidden(),true,"Clicking outside dismisses the route panel");
   await page.locator("#routePanelToggle").click();
   const measureTransitControls=()=>page.locator("#carRoutePanel").evaluate(panel=>{
    const rect=node=>node.getBoundingClientRect();
    const bounds=rect(panel);
    const list=[...panel.querySelectorAll(".car-route-transport .car-route-round")].filter(node=>node.getClientRects().length);
    const buttons=list.map(rect).sort((a,b)=>a.left-b.left);
    const fields=[...panel.querySelectorAll(".transit-controls .transit-field")].map(rect);
    return {box:[bounds.x,bounds.y,bounds.width,bounds.height],gaps:buttons.slice(1).map((b,i)=>b.left-buttons[i].right),
     dates:fields.map(b=>[b.x,b.y,b.right,b.height]),body:panel.querySelector("#routeScroll").scrollHeight,view:panel.querySelector("#routeScroll").clientHeight};
   });
   const carLayout=await measureTransitControls();
   const transitCalls=[];
   let guideSearchTime;
   let resumeTransit;
   const transitGate=new Promise(resolve=>{resumeTransit=resolve;});
   await page.route("https://api.transitous.org/api/v6/map/stops?**",entry=>
    entry.fulfill({json:[],headers:{"Access-Control-Allow-Origin":"*"}}));
   await page.route("https://api.transitous.org/api/v6/trip?**",entry=>
    entry.fulfill({status:404,json:{},headers:{"Access-Control-Allow-Origin":"*"}}));
   await page.route("https://api.transitous.org/api/v6/plan?**",async entry=>{
    await transitGate;
    const params=new URL(entry.request().url()).searchParams;
    const base=Date.parse(params.get("time"));
    transitCalls.push([...params.entries()]);
    const at=minute=>new Date(base+minute*60000).toISOString();
    const travel=(mode,start,end,from,to,tripId,lon)=>({
     mode,startTime:at(start),endTime:at(end),from:{name:from,stopId:from,track:"2"},to:{name:to,stopId:to,track:"2"},
     tripId,legGeometry:{points:encode(mode==="WALK"?[{lat:48.7,lon},{lat:48.7001,lon:lon+.0001}]:[{lat:48.7,lon},{lat:48.8,lon:lon+.05}]),precision:6}
    });
    const a=params.get("arriveBy")==="true"?-60:0;
    const route=(legs,end)=>({startTime:legs[0].startTime,endTime:at(end),legs});
    assert.equal(params.get("maxPreTransitTime"),"1800");
    assert.equal(params.get("maxPostTransitTime"),"1800");
    if(params.get("numItineraries")==="15"&&params.get("time")===guideSearchTime){
     await entry.fulfill({json:{itineraries:[route([{
      ...travel("BUS",12,33,"B","C","guide-later",9.05),displayName:"Bus 456"
     }],33)]},headers:{"Access-Control-Allow-Origin":"*"}});
     return;
    }
    const partial=(params.get("toPlace")==="B"&&params.get("arriveBy")==="true")||
      (params.get("fromPlace")==="B"&&params.get("searchWindow")==="7200");
     assert.equal(params.get("numItineraries"),partial?"3":"15");
     assert.equal(params.get("maxItineraries"),partial?"3":"15");
    if(params.get("arriveBy")==="true"&&params.get("toPlace")==="B"){
     await entry.fulfill({json:{itineraries:[route([travel("BUS",-25,0,"A","B","earlier",9)],0)]},
      headers:{"Access-Control-Allow-Origin":"*"}});
     return;
    }
    if(params.get("fromPlace")==="B"&&params.get("searchWindow")==="7200"){
     await entry.fulfill({json:{itineraries:[route([{
      ...travel("BUS",0,45,"B","C","replacement",9.05),displayName:"Bus 123"
     }],45)]},headers:{"Access-Control-Allow-Origin":"*"}});
     return;
    }
    await entry.fulfill({json:{itineraries:[
     route([travel("LONG_DISTANCE",a,a+25,"A","B","ICE1",9),travel("WALK",a+25,a+28,"B","B","WALK1",9.05),travel("LONG_DISTANCE",a+30,a+45,"B","C","ICE2",9.05)],a+45),
     params.get("arriveBy")==="true"&&!params.get("additionalTransferTime")
      ?route([travel("BUS",a-20,a+25,"A","B","BUS1",9),travel("BUS",a+30,a+50,"B","C","BUS2",9.05)],a+50)
      :route([travel("BUS",a+5,a+90,"A","C","BUS",9)],a+90)
    ]},headers:{"Access-Control-Allow-Origin":"*"}});
   });
   const modeClickedAt=Date.now();
   await page.getByRole("button",{name:"ÖPNV",exact:true}).click();
   // Only the magnifier starts a search after time, date and mode edits.
   const searchButton=page.getByRole("button",{name:"Verbindungen suchen",exact:true});
   const progress=page.getByRole("progressbar",{name:"Verbindungen werden gesucht"});
   const options=page.locator("#transitAlternatives button");
   assert.deepEqual(await options.allTextContents(),["A","B","C"]);
   assert.equal(await page.locator("#transitAlternatives button:visible").count(),3);
   assert.equal(await page.locator("#transitAlternatives button:disabled").count(),3);
   assert.deepEqual(await page.locator("#transitWhen option").allTextContents(),["Abfahrt","Ankunft"]);
   assert.equal(await page.locator("#transitWhen").inputValue(),"depart");
   assert.equal(await searchButton.isDisabled(),true);
   await progress.waitFor({state:"visible"});
   assert.equal(await progress.getAttribute("value"),null,"Pending search has no known percentage");
   assert.match(await page.locator("#transitSearchPhase").textContent(),/Fahrplanauskunft wird angefragt/);
   resumeTransit();
   await page.locator("#transitAlternatives button:enabled").first().waitFor();
   assert.equal(await progress.isHidden(),true);
   assert.equal(transitCalls.length,1);
   const initialSearch=Object.fromEntries(transitCalls[0]);
   assert.notEqual(initialSearch.arriveBy,"true");
   assert.ok(Math.abs(Date.parse(initialSearch.time)-modeClickedAt)<120000);
   await page.locator("#transitWhen").selectOption("arrive");
   await page.locator("#transitWhen").selectOption("depart");
   assert.equal(transitCalls.length,1,"Editing the arrival mode keeps the current results");
   assert.equal(await page.getByRole("button",{name:"Auto",exact:true}).isVisible(),false);
   assert.equal(await page.locator("#transitDate").isVisible(),true);
   assert.equal(await page.locator("#routeEnd").isVisible(),true);
   const railLayout=await measureTransitControls();
   assert.deepEqual(railLayout.box,carLayout.box,"identical dialog position and dimensions");
   assert.ok(railLayout.gaps.every(gap=>gap>=carLayout.gaps[0]-.6),JSON.stringify([railLayout.gaps,carLayout.gaps]));
   assert.ok(railLayout.dates[0][1]===railLayout.dates[1][1]&&railLayout.dates[0][2]<railLayout.dates[1][0]);
   assert.equal(await page.locator("#transitVehicle").count(),0);
   const controlGeometry=await page.evaluate(()=>{
    const [date,clock,now,mode,search,reverse,options]=["#transitDateLabel","#transitClockLabel","#transitNow",
     ".transit-select","#transitSearch","#routeReverse","#transitAlternatives button"]
     .map(selector=>document.querySelector(selector).closest(".transit-field,.car-route-round,#transitAlternatives,#transitNow").getBoundingClientRect());
    return {heights:[date,clock,now,mode,search,reverse].map(rect=>rect.height),
     buttonHeights:[...document.querySelectorAll("#transitAlternatives button")].map(button=>button.getBoundingClientRect().height),
     headerDb:document.querySelector(".car-route-head #transitDb + #routeSetLayer")!==null,
     row:[date,clock,now,mode,search].map(rect=>rect.top+rect.height/2),
     columns:[date,clock,now,mode,search].map(rect=>rect.left),
     searchGap:search.left-mode.right,
     topRow:[reverse,options].map(rect=>rect.top+rect.height/2),
     searchColor:getComputedStyle(document.querySelector("#transitSearch")).color};
   });
   assert.equal(new Set(controlGeometry.heights).size,1,JSON.stringify(controlGeometry));
   assert.equal(new Set(controlGeometry.row).size,1);
   assert.deepEqual(controlGeometry.columns,[...controlGeometry.columns].sort((a,b)=>a-b));
   assert.ok(controlGeometry.searchGap>=8,JSON.stringify(controlGeometry));
   assert.ok(controlGeometry.headerDb);
   assert.ok(controlGeometry.buttonHeights.every(height=>height===controlGeometry.heights[0]));
   assert.ok(Math.abs(controlGeometry.topRow[0]-controlGeometry.topRow[1])<1);
   assert.equal(controlGeometry.searchColor,"rgb(184, 24, 45)");
   if(!mobile){
    await page.locator("#transitClockDesktop").fill("09:42");
    await page.locator("#transitClockDesktop").press("Enter");
    await page.waitForFunction(()=>document.querySelector("#transitClockLabel").textContent==="09:42");
   }
   assert.equal(transitCalls.length,1);
   const expectedNow=await page.evaluate(()=>new Intl.DateTimeFormat("sv-SE",{year:"numeric",month:"2-digit",day:"2-digit"}).format(Date.now()));
   const longHold=async selector=>{
    await page.locator(selector).evaluate(async element=>{
     const props={bubbles:true,pointerId:9,pointerType:"touch",isPrimary:true,button:0,clientX:15,clientY:15};
     element.dispatchEvent(new PointerEvent("pointerdown",props));
     await new Promise(resolve=>setTimeout(resolve,730));
     element.dispatchEvent(new PointerEvent("pointerup",props));
    });
   };
   await longHold("#transitDate");
   assert.equal(await page.locator("#transitDate").inputValue(),expectedNow);
   assert.equal(transitCalls.length,1,"Date long press must not search");
   await longHold("#transitClock");
   assert.equal(await page.locator("#transitClock").inputValue(),
    await page.evaluate(()=>new Intl.DateTimeFormat("de-DE",{hour:"2-digit",minute:"2-digit"}).format(Date.now())));
   assert.equal(transitCalls.length,1,"Time long press must not search");
   await page.locator("#transitDate").fill("2000-01-01");
   await page.locator("#transitNow").click();
   assert.equal(await page.locator("#transitDate").inputValue(),expectedNow);
   assert.equal(transitCalls.length,1,"The now button updates fields without starting a search");
   const confirmed=await page.locator(".transit-field").evaluateAll(fields=>
    fields.slice(0,2).map(field=>getComputedStyle(field).backgroundColor));
   assert.deepEqual(confirmed,["rgb(201, 238, 203)","rgb(201, 238, 203)"]);
   if(await page.locator("#transitClockDesktop").isVisible()){
    assert.equal(await page.locator("#transitClockDesktop").evaluate(input=>getComputedStyle(input).backgroundColor),
     "rgba(0, 0, 0, 0)","The desktop clock input must let the green field background show through");
   }
   const requestedMinute=await page.evaluate(()=>new Date(document.querySelector("#transitDate").value+
    "T"+document.querySelector("#transitClock").value).getTime());
   await searchButton.click();
   await page.locator("#transitAlternatives button:enabled").first().waitFor();
   assert.equal(transitCalls.length,2);
   assert.equal(Date.parse(Object.fromEntries(transitCalls.at(-1)).time),requestedMinute);
   assert.equal(await page.locator("#transitDate").inputValue(),expectedNow);
   assert.equal(await page.locator("#transitClock").isDisabled(),false);
   assert.equal(await page.locator("#transitWhen").inputValue(),"depart");
   await page.locator("#transitWhen").selectOption("arrive");
   await page.locator("#transitClock").evaluate(input=>{input.value="12:00";input.dispatchEvent(new Event("change",{bubbles:true}));});
   assert.equal(transitCalls.length,2);
   assert.equal(await progress.isHidden(),true);
   await searchButton.click();
   await page.locator("#transitAlternatives button:enabled").first().waitFor();
   assert.equal(await options.nth(2).isDisabled(),true);
   assert.equal(await options.first().getAttribute("aria-pressed"),"true");
   await options.nth(1).click();
   assert.match(await page.locator("#routeSummary").textContent(),/• B$/);
   await options.first().click();
   assert.match(await page.locator("#routeSummary").textContent(),/– \[45 min\] – .* • A$/);
   const backwardChevron=page.locator('summary[aria-label="Früher an dieser Haltestelle ankommen"]').first();
   const alignment=await backwardChevron.evaluate(trigger=>{
    const row=trigger.closest(".transit-leg-row");
    const center=el=>{const r=el.getBoundingClientRect();return (r.top+r.bottom)/2;};
    return [
     [".transit-leg-number",".transit-leg-depart",".transit-leg-from",".transit-transfer-trigger"],
     [".transit-leg-duration",".transit-leg-icon",".transit-leg-title"]
    ].map(selectors=>selectors.map(selector=>center(row.querySelector(selector))));
   });
   assert.ok(alignment.every(line=>Math.max(...line)-Math.min(...line)<1),JSON.stringify(alignment));
   await backwardChevron.click();
   await page.locator(".transit-transfer-menu[open]").getByRole("button",{name:"−10 min",exact:true}).click();
   await page.locator(".transit-comparison").waitFor();
   assert.match(await page.locator("#routeSummary").textContent(),/10:50 .* – 11:45 • A$/);
   const backwardRequest=transitCalls.map(row=>Object.fromEntries(row)).find(row=>row.toPlace==="B"&&row.arriveBy==="true");
   const fullRequest=transitCalls.map(row=>Object.fromEntries(row)).find(row=>row.toPlace!=="B"&&row.arriveBy==="true");
   assert.ok(backwardRequest);
   assert.equal(Date.parse(backwardRequest.time),Date.parse(fullRequest.time)-45*60000);
   assert.match(await page.locator(".transit-leg-walk .transit-leg-title").first().textContent(),/Umstieg · Fußweg/);
   await page.locator("#transitWhen").selectOption("depart");
   const beforeDepart=transitCalls.length;
   assert.equal(transitCalls.length,beforeDepart);
   await searchButton.click();
   await page.locator("#transitAlternatives button:enabled").first().waitFor();

   assert.equal(await page.locator(".transit-leg-icon").count(),3);
   assert.equal(await page.locator(".transit-leg-walk .transit-leg-duration").textContent(),"5 Min.");
   assert.match(await page.locator(".transit-leg-walk .transit-leg-title").textContent(),/Umstieg · Fußweg · [\d.]+ m/);
   assert.equal(await page.locator(".transit-leg-number").first().textContent(),"1");
   assert.match(await page.locator("#routeLegs").textContent(),/Gleis 2/);
   const legs=page.locator("#routeLegs .transit-leg");
   assert.deepEqual(await legs.locator(".transit-leg-duration").allTextContents(),["25 Min.","5 Min.","15 Min."]);
   assert.equal(await legs.locator(".transit-leg-arrive").count(),0);
   assert.equal(await legs.last().locator(".transit-leg-depart").textContent(),"12:30");
   assert.deepEqual(await page.locator(".p2m-route-line-label small").allTextContents(),["12:00 – 12:25","12:30 – 12:45"]);
   const toggleStacks=await page.evaluate(()=>{
    const labels=document.querySelector("#labelsToggle");
    const button=document.querySelector("#pinInfoButton");
    const panel=document.querySelector("#carRoutePanel");
    return [labels,button,panel].map(el=>Number(getComputedStyle(el).zIndex));
   });
   assert.equal(toggleStacks[0],toggleStacks[1]);
   assert.ok(toggleStacks[0]<toggleStacks[2]);
   await page.locator("#routePanelToggle").click();
   await page.locator("#labelsToggle").click({button:"right"});
   const transitLabels=page.locator('[data-name-label="transit"]');
   await transitLabels.uncheck();
   assert.equal(await page.locator(".p2m-route-line-label").count(),0);
   assert.equal(await legs.count(),3);
   await transitLabels.check();
   assert.equal(await page.locator(".p2m-route-line-label").count(),2);
   await page.keyboard.press("Escape");
   await page.locator("#routePanelToggle").click();
   const originalDirection=Object.fromEntries(transitCalls.at(-1));
   const callsBeforeReverse=transitCalls.length;
   await page.locator("#routeReverse").click();
   await page.waitForFunction(()=>document.querySelectorAll(".transit-leg").length===3);
   assert.equal(transitCalls.length,callsBeforeReverse+1);
   const reverseDirection=Object.fromEntries(transitCalls.at(-1));
   assert.equal(reverseDirection.fromPlace,originalDirection.toPlace);
   assert.equal(reverseDirection.toPlace,originalDirection.fromPlace);
   assert.equal(reverseDirection.time,originalDirection.time);
   assert.equal(reverseDirection.arriveBy,originalDirection.arriveBy);
   await page.locator("#routeReverse").click();
   await page.waitForFunction(()=>document.querySelectorAll(".transit-leg").length===3);
   const selectedYellow=await options.first().evaluate(button=>getComputedStyle(button).backgroundColor);
   assert.match(selectedYellow,/^rgb(?:\(255, 196, 0\))$|^color\(srgb 1 0\.7686\d* 0\)$/);
   const travelStart=Date.parse(Object.fromEntries(transitCalls.at(-1)).time);
   await page.evaluate(start=>{
    window.realTransitNow=Date.now;
    window.testTravelTime=start-23000;
    Date.now=()=>window.testTravelTime;
   },travelStart);
   const guide=page.locator("#transitGuide");
   const requestCount=transitCalls.length;
   await page.locator("#transitGuideOpen").click();
   await guide.waitFor();
   assert.match(await guide.textContent(),/Reisebeginn.*in 23 Sek\./);
   assert.equal(await page.locator("#routeScroll").isHidden(),true);
   await guide.getByRole("button",{name:"Dialog ausblenden"}).click();
   await page.locator("#routePanelToggle").click();
   await guide.waitFor();
   assert.equal(transitCalls.length,requestCount);
   await page.setViewportSize({width:320,height:568});
   const box=await guide.boundingBox();
   assert.ok(box.x>=0&&box.x+box.width<=320);
   await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
   const smallLayout=await guide.evaluate(node=>{
    const panel=node.getBoundingClientRect();
    const search=document.querySelector("#searchForm").getBoundingClientRect();
    const cards=[...node.querySelectorAll(".journey-card:not(.hidden)")].map(card=>card.getBoundingClientRect());
    return {count:cards.length,complete:cards.every(card=>card.bottom<=panel.bottom+1),
     mapSpace:panel.top-search.bottom};
   });
   assert.ok(smallLayout.count>=2&&smallLayout.count<=3&&smallLayout.complete,JSON.stringify(smallLayout));
   if(smallLayout.count===3)assert.ok(smallLayout.mapSpace>=150,JSON.stringify(smallLayout));
   await page.setViewportSize(viewport);
   await page.evaluate(start=>{window.testTravelTime=start+4*60000;},travelStart);
   await guide.locator(".journey-card.active").getByText(/ICE1|Fernzug/).waitFor();
   await page.waitForFunction(()=>document.querySelector('path[stroke="#e5b722"]'));
   await guide.getByRole("button",{name:"Gesamte Route"}).click();
   await guide.getByText("Gesamte Reise",{exact:true}).waitFor();
   await guide.getByRole("button",{name:"Zur Reisebegleitung"}).click();
   const mapLeg=guide.locator(".journey-card.next").getByRole("button",{name:"Etappe auf Karte"});
   await mapLeg.click();
   await guide.getByRole("button",{name:"Zur Reisebegleitung"}).click();
   await page.evaluate(start=>{window.testTravelTime=start+26*60000;},travelStart);
   await guide.locator(".journey-card.active").getByText("Umsteigen",{exact:true}).waitFor();
   await guide.locator(".journey-card.next").getByRole("button",{name:"Nicht erreicht"}).click();
   const modal=page.getByRole("dialog",{name:"Nicht erreicht"});
   await modal.getByRole("button",{name:"in 60 Min."}).waitFor();
   assert.equal(await modal.getByRole("button",{name:"in 90 Min."}).count(),0);
   await modal.getByRole("button",{name:"Jetzt",exact:true}).click();
   guideSearchTime=new Date(travelStart+28*60000).toISOString();
   await modal.getByRole("button",{name:"OK",exact:true}).click();
   const comparisonDialog=page.getByRole("dialog",{name:"Alternative gefunden"});
   await comparisonDialog.getByRole("button",{name:"Alternative übernehmen"}).waitFor();
   assert.equal(transitCalls.length,requestCount+1);
   const rulePositions=await comparisonDialog.locator("hr").evaluateAll(nodes=>nodes.map(node=>node.getBoundingClientRect().top));
   assert.ok(Math.abs(rulePositions[0]-rulePositions[1])<1);
   await comparisonDialog.getByRole("button",{name:"Alternative übernehmen"}).click();
   await guide.getByRole("button",{name:"Änderung rückgängig"}).click();
   await page.evaluate(start=>{window.testTravelTime=start+46*60000;},travelStart);
   await guide.getByText("Reise beendet",{exact:true}).waitFor();
   await guide.getByRole("button",{name:"Standard-Routingdialog"}).click();
   assert.equal(await guide.isHidden(),true);
   assert.equal(transitCalls.length,requestCount+1);
   await page.evaluate(()=>{Date.now=window.realTransitNow;});
   await legs.first().click();
   assert.equal(await page.locator("path.p2m-route-leg-flash").count(),1);
   await page.keyboard.press("ArrowDown");
   assert.equal(await legs.nth(1).evaluate(node=>node===document.activeElement),true);
   assert.equal(await legs.nth(1).evaluate(node=>node.classList.contains("car-route-selected-leg")),true);
   const selectedVisible=()=>page.locator(".transit-leg.car-route-selected-leg").evaluate(button=>{
    const row=button.closest(".transit-leg-row").getBoundingClientRect();
    const view=document.querySelector("#routeScroll").getBoundingClientRect();
    return row.top>=view.top-1&&row.bottom<=view.bottom+1;
   });
   assert.equal(await selectedVisible(),true);
   await page.keyboard.press("ArrowDown");
   assert.equal(await legs.nth(2).evaluate(node=>node===document.activeElement),true);
   assert.equal(await selectedVisible(),true);
   await page.keyboard.press("ArrowUp");
   assert.equal(await selectedVisible(),true);
   await page.keyboard.press("ArrowUp");
   assert.equal(await legs.first().evaluate(node=>node===document.activeElement),true);
   assert.equal(await selectedVisible(),true);
   assert.equal(await page.locator(".transit-next-departure").count(),0);
   const feederChevron=page.locator('summary[aria-label="Zubringer früher starten"]');
   assert.equal(await feederChevron.count(),1);
   assert.equal(await feederChevron.locator("xpath=../..").locator(".transit-leg").getAttribute("data-leg"),"0");
   await feederChevron.click();
   await page.locator(".transit-transfer-menu[open]").getByRole("button",{name:"−10 min",exact:true}).click();
   await page.locator(".transit-comparison").waitFor();
   assert.match(await page.locator("#routeSummary").textContent(),/11:50 .* – 12:45 • A$/);
   assert.match(await page.locator(".transit-leg-walk .transit-leg-title").first().textContent(),/Umstieg · Fußweg/);
   await page.locator(".transit-comparison").getByRole("button",{name:/^Original/}).click();
   const originalLabel=await page.locator("#routeLegs .transit-leg-title").first().textContent();
   const comparison=page.locator(".transit-comparison");
   const chevron=page.locator('summary[aria-label="Anschluss verpasst"]').first();
   assert.equal(await chevron.locator("xpath=../..").locator(".transit-leg-walk").count(),0);
   assert.match(await chevron.locator("xpath=../..").locator(".transit-leg").getAttribute("data-leg"),/^2$/);
   await chevron.click();
   const transferDelays=page.locator(".transit-transfer-menu[open] .transit-transfer-delay");
   assert.deepEqual(await transferDelays.allTextContents(),["+5 min","+10 min","+15 min","+20 min","+30 min","+45 min","+60 min","+90 min"]);
   await transferDelays.first().waitFor();
   const menuGeometry=await transferDelays.evaluateAll(buttons=>{
    const trigger=buttons[0].closest("details").querySelector("summary").getBoundingClientRect();
    const box=buttons[0].parentElement.getBoundingClientRect();
    const positions=buttons.map(button=>{
     const rect=button.getBoundingClientRect();
     const hit=document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2);
     const range=document.createRange();range.selectNodeContents(button);
     return {x:rect.x,y:rect.y,oneLine:range.getClientRects().length===1,hit:button.contains(hit)};
    });
    return {leftOfTrigger:box.right<=trigger.left,positions};
   });
   assert.ok(menuGeometry.leftOfTrigger,JSON.stringify(menuGeometry));
   assert.ok(menuGeometry.positions.every(button=>button.oneLine&&button.hit),JSON.stringify(menuGeometry));
   assert.equal(new Set(menuGeometry.positions.map(button=>button.x)).size,2);
   assert.equal(new Set(menuGeometry.positions.map(button=>button.y)).size,4);
   await transferDelays.filter({hasText:"+20 min"}).click();
   await page.locator("#routeLegs .transit-leg-title").filter({hasText:"Bus 123"}).waitFor();
   assert.equal(await comparison.count(),1);
   assert.match(await page.locator("#routeLegs .transit-leg-walk .transit-leg-title").textContent(),/Umstieg · Fußweg/);
   assert.equal(await page.locator("#routeLegs .transit-leg-title").first().textContent(),originalLabel);
   await comparison.getByRole("button",{name:/^Original/}).click();
   assert.equal(await page.locator("#routeLegs .transit-leg-title").filter({hasText:"Bus 123"}).count(),0);
   await comparison.getByRole("button",{name:/^Alternative/}).click();
   assert.equal(transitCalls.filter(row=>{
    const params=Object.fromEntries(row);
    return params.fromPlace==="B"&&params.searchWindow==="7200"&&params.numItineraries==="3";
   }).length,1);
   await page.getByRole("button",{name:"ÖPNV",exact:true}).click();
   assert.equal(await page.getByRole("button",{name:"Auto",exact:true}).isVisible(),true);
   const expandedLayout=await measureTransitControls();
   assert.deepEqual(expandedLayout.gaps,carLayout.gaps,"expanded vehicle toolbar matches standard button spacing");
   await page.getByRole("button",{name:"Auto",exact:true}).click();
   const requestsBeforeReturn=transitCalls.length;
   await page.getByRole("button",{name:"ÖPNV",exact:true}).click();
   await options.first().and(page.locator("button:enabled")).waitFor();
   assert.equal(transitCalls.length,requestsBeforeReturn+1,"Switching to public transport starts a new departure search");
   await options.nth(1).click();
   await page.waitForTimeout(700);
   await mapSurface.click({position:{x:100,y:120}});
   assert.equal(await page.locator("#carRoutePanel").isVisible(),true);
   await chooser.waitFor();
   await chooser.getByRole("button",{name:"Richtungsflagge setzen"}).click();
   assert.equal(await page.locator(".p2m-route-guide-holder").count(),1);
   assert.equal(await page.locator("#carRoutePanel").isVisible(),true);
   await options.first().click();
   assert.equal(await page.locator(".p2m-route-guide-holder").count(),0);
   await options.nth(1).click();
   assert.equal(await page.locator(".p2m-route-guide-holder").count(),1);
   await options.first().click();
   await page.evaluate(()=>document.querySelector("#routeScroll").scrollTop=0);
   const routeLabels=await page.locator(".transit-leg").evaluateAll(rows=>rows.map(row=>({
    tracks:getComputedStyle(row).gridTemplateRows.split(" ").length,
    color:row.querySelector(".transit-leg-from")?.textContent
   })));
   assert.ok(routeLabels.every(row=>row.tracks===2&&row.color));
   assert.equal(await options.first().evaluate(node=>getComputedStyle(node).color),"rgb(29, 40, 52)");
   assert.notEqual(await options.first().evaluate(node=>getComputedStyle(node).backgroundColor),
    await options.nth(1).evaluate(node=>getComputedStyle(node).backgroundColor));
   for(let i=0;i<2;i++){
    await page.locator("#carRoutePanel").getByRole("button",{name:"Route als GPX-Pfad speichern"}).click();
    await page.locator("#temporaryLayerPicker").getByText("GPX-Pfad speichern in:",{exact:true}).waitFor();
    await page.locator("#temporaryLayerPicker").getByRole("option",{name:/Privat/}).click();
   }
   const waitForGpxSaves=async()=>{
    for(let attempt=0;attempt<50;attempt++){
     const count=await page.evaluate(async()=>{
      const store=await window.Pin2MapIndexedDBProjectStore.open();
      try{return (await store.loadProject()).rivers.filter(line=>line.kind==="track").length;}
      finally{store.close();}
     });
     if(count>=2)return;
     await page.waitForTimeout(100);
    }
    assert.fail("GPX route was not saved. "+await page.locator("#notice").textContent());
   };
   await waitForGpxSaves();
   await page.reload({waitUntil:"domcontentloaded"});
   await page.locator(".pin-zoom-buttons").waitFor();
   const exported=await page.evaluate(async()=>{
    const store=await window.Pin2MapIndexedDBProjectStore.open();
    try{
     const saved=await store.loadProject();
     return {tracks:saved.rivers.filter(line=>line.kind==="track"),attachments:saved.pins.filter(pin=>pin.gpxAttachment).length,savedSets:saved.routingSets.length};
    }finally{store.close();}
   });
   assert.equal(exported.savedSets,0);
   assert.equal(exported.attachments,0);
   assert.deepEqual(exported.tracks.map(pin=>pin.name),["Route - ÖPNV","Route - ÖPNV (2)"]);
   assert.ok(exported.tracks.every(pin=>pin.layerId==="private"&&pin.chains.length>0));
   // Exercise the actual settings reset in the test-only browser project.
   await page.evaluate(()=>{
    localStorage.setItem("foreign-test-key","keep");
    localStorage.setItem("pin2map-route-time-factors:"+location.pathname,"{}");
   });
   await page.locator("#settingsButton").click();
   await page.locator("#settingsGeneralTab").click();
   await page.locator("#settingsGeneralContent .settings-storage summary").click();
   const storageDetails=page.locator("#settingsStorageDetails");
   await storageDetails.getByText("Pins und Anhänge",{exact:true}).waitFor();
   assert.match(await storageDetails.getByText("Pins und Anhänge",{exact:true}).locator("..").textContent(),/· 3/);
   const reset=page.locator("#settingsResetData");
   page.once("dialog",dialog=>dialog.dismiss());
   await reset.click();
   assert.equal(await page.locator("#map .pin-icon").count(),3);
   page.once("dialog",dialog=>dialog.accept());
   await Promise.all([page.waitForEvent("framenavigated"),reset.click()]);
   await page.locator(".pin-zoom-buttons").waitFor();
   assert.equal(await page.locator("#map .pin-icon").count(),0);
   const remaining=await page.evaluate(()=>[localStorage.getItem("foreign-test-key"),
    localStorage.getItem("pin2map-route-time-factors:"+location.pathname)]);
   assert.deepEqual(remaining,["keep",null]);
   assert.deepEqual(errors,[],"Browser script errors");
   console.log("PASS routing real UI",engineName,viewport.width,"hard legs, fixed toolbar, reverse, collapse, soft guide persistence");
   await ctx.close();
  }
 }finally{await browser.close();}
}
})().catch(e=>{console.error(e);process.exitCode=1});
