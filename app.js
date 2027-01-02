"use strict";
(function () {
  const $ = id => document.getElementById(id);
  const projectModel = window.Pin2MapProjectModel;
  if (!projectModel) throw new Error("pin2map project-model.js must load before app.js");
  const PRIVATE_ID = projectModel.PRIVATE_ID;
  const COLORS = projectModel.DEFAULT_COLORS;
  const defaults = projectModel.defaultProject;
  const pinOps = window.Pin2MapPinOperations;
  const pinFilter = window.Pin2MapPinFilter;
  const fitVisiblePins = window.Pin2MapFitVisiblePins;
  const fitVisibleProject = window.Pin2MapFitVisibleProject;
  const filterOps = window.Pin2MapFilterOperations;
  const placeDomain = window.Pin2MapPlaceSearch;
  const geoFetch=window.Pin2MapNominatimGeocoder.pacedTransport((...args)=>fetch(...args));
  const geocoder=new window.Pin2MapNominatimGeocoder({
    fetchImpl:geoFetch,language:"de"
  });
  const placeSearch = new window.Pin2MapPlaceSearchService({
    domain:placeDomain,geocoder
  });
  const layerOps = window.Pin2MapLayerOperations;
  const projectFeatures=window.Pin2MapProjectFeatures;
  const riverGeometry=window.Pin2MapRiverGeometry;
  const areaFinder=new window.Pin2MapNominatimAreaFinder.NominatimAreaFinder({
    fetchImpl:geoFetch
  });
  const plateSearch=new window.Pin2MapLicensePlateSearch({
    catalog:window.Pin2MapLicensePlateCatalog,areaFinder
  });
  const riverFinder=new window.Pin2MapOsmWatercourseFinder.OsmWatercourseFinder({
    fetchImpl:geoFetch
  });
  const currentPinFilter = pinFilter.createFilter();
  const objectSearch=window.Pin2MapObjectSearch;
  let objectSearchSpotlight=null,importSpotlight=null,notesSpotlight=null,notesMapView=null;
  let importedPinIds=new Set(),importSpotlightTimer;
  const recentObjectFlash=new window.Pin2MapRecentObjectFlash({
    now:()=>Date.now(),
    schedule:(callback,ms)=>setTimeout(callback,ms),
    onExpire:()=>{renderMarkers();renderGeometry();}
  });
  const activeFlashIds=()=>recentObjectFlash.activeIds();
  function flashNewObject(type,id){recentObjectFlash.flash(type,id);}
  let projectStore, state = defaults(), mapAdapter, markerView, moveView, moveGuide, panelPositioner, moveController;
  const uiState = new window.Pin2MapUIState();
  let gestures,pinOverlapZoom,featureOverlapZoom,favoritesPanel;
  let temporarySearchEntry=null;
  const revealedObjects=new Set();
  const duplicateDialog=new window.Pin2MapObjectDuplicateDialog({
    dialog:$("objectDuplicateDialog"),select:$("objectDuplicateChoice")
  });
  let activeTrackId=null;
  let mapActionChooser,geometryEditor,searchTypeMenu,gpsLocation,liveGps,liveTrack,platePanel,temporaryLayerPicker,quickRouteDialog;
  let navigationPilot,navigationPreparation;
   let routeSession=null,routePanel=null,routeMapView=null;
   let routeGuideSession=null;
   let renderRouteGuides=()=>{};
  let pendingNewGpsPinId=null,temporaryInfoPin=null;
  const favorites=window.Pin2MapMapFavorites;
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : "pin-" + Date.now() + "-" + Math.random().toString(36).slice(2));
  const layerById = id => layerOps.find(state,id);
  const selectedPin = () => pinOps.findPin(state,uiState.selectedPinId);
  const cleanText = projectModel.cleanText;
  const uiShell = new window.Pin2MapUIShell({getElement:$,mountLabelIcon:(button,name)=>window.Pin2MapIcons.mount(button,name)});
  const pinEditorView = new window.Pin2MapPinEditorView({
    getElement:$,document,scheduleFrame:callback=>window.requestAnimationFrame(callback)
  });
  const searchView = new window.Pin2MapSearchResultsView({
    container:$("searchResults"),document,
    onChoose:(result,action)=>{
      searchForm.cancel();
      if(result.postalCode){
        searchView.hide();
        const label=placeDomain.title(result);
        const address=placeDomain.fullAddress(result);
        if(action==="pin")showTemporaryObject({kind:"point",label,address,point:{lat:Number(result.lat),lng:Number(result.lon)}});
        else if(result.canCreateArea)showTemporaryObject({kind:"area",label,geojson:result.geojson});
      }else if(result.__plateChoice)showPlateSelection(result.__plateChoice);
      else if(result.__plateEntry)void choosePlateResult(result.__plateEntry);
      else if(result.__featureType&&!(result.__featureType==="pinSearch"&&action==="pin"))void chooseGeometryResult(result,action);
      else choosePlace(result);
    },
    onCancel:()=>{searchForm.cancel();cancelGeometrySearch();},
    titleOf:result=>result.__plateChoice?result.choiceTitle:
      result.__plateEntry?result.label:result.__featureType?
      (placeDomain.title(result)||"Unbenannt"):
      placeDomain.title(result),
    detailOf:result=>result.__plateChoice?result.choiceDetail:
      result.__plateEntry?
      (result.status==="historic"?"Historischer Code · ":
        result.status==="unknown"?"Heutige Vergabe ungeprüft · ":"")+
        result.country+" · "+(result.jurisdictionVerified?
          "Zulassungsgebiet: "+result.registrationArea+
          (result.namesakePlace?" · namensgebender Ort: "+result.namesakePlace:""):
          result.jurisdictionEvidence==="secondary"?
            "Zulassungsgebiet aus Sekundärquelle, amtlich ungeprüft · "+result.admin:
            result.admin)+
        (result.source==="community-check-2026"?" · Regionscode aus Referenzliste":"")+
        " · geografische Verortung":
      result.__featureType?
      (result.detail||result.display_name||result.type||"OpenStreetMap"):
      placeDomain.detail(result),
    kindOf:result=>result.__plateEntry||result.__plateChoice||result.__featureType?
      null:placeDomain.kind(result),
    featureIconOf:result=>result.__plateChoice?
      (result.kind==="point"?"pin":"area"):
      result.__plateEntry?"plate":result.__featureType==="river"?"river":
      result.__featureType==="lake"?"lake":
      result.__featureType?"area":null,
    icons:window.Pin2MapIcons,
    duplicateCoordinates:results=>results.some(r=>(r.__featureType&&r.__featureType!=="pinSearch")||r.__plateEntry||r.__plateChoice)?[]:
      placeDomain.duplicateCoordinates(results)
  });
  const palette=window.Pin2MapLayerPalette;
  const layerView = new window.Pin2MapLayerView({
    getElement:$,document,
    onVisibility:(id,visible)=>{
      clearSearchObject();
      revealedObjects.clear();
      filterOps.setLayerVisible(state,id,visible);
      save();renderLayers();renderMarkers();renderGeometry();renderPinPanel();
      fitVisibleProject.fit({project:state,pinFilter,currentFilter:currentPinFilter,
        mapPort:mapAdapter,onFit:updatePanelLayout});
    },
    onObjectVisibility:(id,kind)=>{
      const layer=layerById(id);
      if(!layer)return;
      revealedObjects.clear();
      const enabled=pinFilter.OBJECT_KINDS.filter(type=>
        type===kind?!pinFilter.showsObject(layer,type):pinFilter.showsObject(layer,type));
      if(enabled.length===pinFilter.OBJECT_KINDS.length)delete layer.objectVisibility;
      else layer.objectVisibility=enabled;
      save();renderLayers();renderMarkers();renderGeometry();
    },
    onDelete:id=>deleteLayerOrPrivatePins(id),
    onDeleteContents:id=>{
      if(!layerOps.deleteContents(state,id))return;
      save();renderLayers();renderMarkers();renderGeometry();renderPinPanel();
      showNotice("Alle Objekte der Ebene gelöscht");
    },
    onDeleteLayer:id=>{
      if(!layerOps.removeEntireLayer(state,id))return;
      save();renderLayers();renderMarkers();renderGeometry();renderPinPanel();
      showNotice("Ebene und enthaltene Objekte gelöscht");
    },
    onRename:(id,name,color,colorIndex)=>{
      if(!layerOps.renameAndColor(state,id,name,color,cleanText,palette.hex)){
        showNotice("Name oder Farbe ungültig oder bereits vergeben");return;
      }
      save();renderLayers();renderMarkers();renderGeometry();renderPinPanel();
    },
    onCreate:(name,color,index)=>{
      const result=layerCreation.createConfigured(name,color,index);
      if(!result)return;
      renderGeometry();layerView.start(null);showNotice("Ebene hinzugefügt");
    },
    onOpenRoutingSet:id=>{
      const saved=state.routingSets.find(set=>set.id===id);
      if(!saved)return;
      if(![saved.routing.plan.startId,saved.routing.plan.targetId].every(id=>pinOps.findPin(state,id))){
        showNotice("Start oder Ziel des gespeicherten Routing-Sets fehlt.");return;
      }
      closeAllMapMenus();
      state.routeGuideOptions=structuredClone(saved.guides);
      state.routeGuides=[];
      routePanel.setVisible(true);
      routeSession.restoreSet(saved.routing);
    },
    onChooseLayer:id=>{
      clearSearchObject();
      layerView.close();
      fitVisibleProject.fit({project:state,layerId:id,mapPort:mapAdapter,onFit:updatePanelLayout});
    },
    getPalette:()=>palette.colors(state).standard,
    getNextIndex:()=>palette.nextLayerColorIndex(state),
    getSuggestedName:()=>window.Pin2MapLayerCreation.suggestedName(),
    onVisibilityCycle:visibleById=>{
      clearSearchObject();
      revealedObjects.clear();
      for(const [id,visible] of Object.entries(visibleById))
        filterOps.setLayerVisible(state,id,visible);
      save();renderLayers();renderMarkers();renderGeometry();renderPinPanel();
    },
    onReorder:(fromId,toId)=>{
      if(!layerOps.reorder(state,fromId,toId))return;
      save();renderLayers();renderMarkers();renderGeometry();renderPinPanel();
    },
    onMergeRequest:(selectedIds,targetId)=>{
      const result=layerOps.merge(state,selectedIds,targetId);
      if(!result){showNotice("Ungültige Zusammenführung");return false;}
      fileTracking.recordMerge(result.sourceIds,result.targetId);
      save();renderLayers();renderMarkers();renderGeometry();renderPinPanel();
      showNotice("Ebenen erfolgreich zusammengeführt");
      return true;
    }
  });
  const pinLayerPicker = new window.Pin2MapPinLayerPicker({getElement:$,document,withinPanel:true});
  const pinInfoService=new window.Pin2MapPinInfoService.PinInfoService({
    provider:new window.Pin2MapPinInfoProvider({
      forecast:new window.Pin2MapOpenMeteoPinInfo({fetchImpl:(...args)=>fetch(...args)}),
      climatology:new window.Pin2MapNasaPowerClimatology({fetchImpl:(...args)=>fetch(...args)}),
      precipitation:new window.Pin2MapNasaPowerPrecipitation({fetchImpl:(...args)=>fetch(...args)}),
      sunTimes:new window.Pin2MapMonthlySunTimes({fetchImpl:(...args)=>fetch(...args)})
    }),
    onUpdate:renderPinInfoLabels,
    onLoadingChange:loading=>pinInfoMenu.setLoading(loading),
    onError:()=>showNotice("Pin-Informationen vorübergehend nicht verfügbar")
  });
  const pinInfoMenu=new window.Pin2MapPinInfoMenu({
    getElement:$,document,icons:window.Pin2MapIcons,
    onOpening:()=>{basemapMenu.close();nameLabelMenu.close();uiShell.closePanels();searchView.hide();},
    getRestoredMode:()=>state.pinInfoLastMode!=="off"&&window.Pin2MapPinInfoService.MODES.includes(state.pinInfoLastMode)?
      state.pinInfoLastMode:"elevation",
    onPeriodChange:(mode,period)=>{
      const field=mode==="daily"?"pinInfoDailyPeriod":mode==="precipitation"?"pinInfoPrecipitationPeriod":"pinInfoSunPeriod";
      if(state[field]!==period||state.pinInfoMode!==mode){
        state[field]=period;
        state.pinInfoMode=mode;
        if(mode!=="off")state.pinInfoLastMode=mode;
        pinInfoService.setMode(mode,period);
        pinInfoMenu.render(mode,{daily:state.pinInfoDailyPeriod,precipitation:state.pinInfoPrecipitationPeriod,sun:state.pinInfoSunPeriod});
        save();renderPinInfoLabels();
      }
    },
    onSelect:mode=>{
      if(state.pinInfoMode!==mode){
        state.pinInfoLastMode=mode==="off"?state.pinInfoMode:mode;
        state.pinInfoMode=mode;
        const period=mode==="daily"?state.pinInfoDailyPeriod:
          mode==="sun"?state.pinInfoSunPeriod:mode==="precipitation"?state.pinInfoPrecipitationPeriod:"today";
        pinInfoService.setMode(mode,period);
        pinInfoMenu.render(mode,{daily:state.pinInfoDailyPeriod,precipitation:state.pinInfoPrecipitationPeriod,sun:state.pinInfoSunPeriod});
        save();renderPinInfoLabels();
      }
    }
  });
  function syncPinInfoDisplay(){
    const {MODES,PERIODS}=window.Pin2MapPinInfoService;
    if(!MODES.includes(state.pinInfoMode))state.pinInfoMode="off";
    if(!MODES.includes(state.pinInfoLastMode))state.pinInfoLastMode="elevation";
    const periods={
      daily:state.pinInfoDailyPeriod,
      precipitation:state.pinInfoPrecipitationPeriod,
      sun:state.pinInfoSunPeriod
    };
    for(const mode of Object.keys(periods)){
      if(!PERIODS.includes(periods[mode])||(periods[mode]==="year"&&mode!=="precipitation"))
        periods[mode]="today";
    }
    state.pinInfoDailyPeriod=periods.daily;
    state.pinInfoPrecipitationPeriod=periods.precipitation;
    state.pinInfoSunPeriod=periods.sun;
    pinInfoService.setMode(state.pinInfoMode,periods[state.pinInfoMode]||"today");
    pinInfoMenu.render(state.pinInfoMode,periods);
  }
  const satelliteInspector=new window.Pin2MapSatelliteInspector({
    getElement:$,document,
    mapPort:{
      getViewport:()=>mapAdapter.getImageryQueryViewport(),
      showSatelliteSelection:p=>mapAdapter.showSatelliteSelection(p),
      clearSatelliteSelection:()=>mapAdapter?.clearSatelliteSelection(),
      setInspectionCursor:active=>mapAdapter?.setInspectionCursor(active)
    },
    provider:new window.Pin2MapEsriImageryMetadata({fetchImpl:(...args)=>fetch(...args)}),
    onNotice:message=>showNotice(message)
  });
  const basemapMenu = new window.Pin2MapBasemapMenu({
    getElement:$,document,
    onOpening:()=>{pinInfoMenu.close();nameLabelMenu.close();uiShell.closePanels();searchView.hide();},
    onSelect:value=>{
      if(offlineMaps?.current){offlineMaps.clear();state.basemap=value;setTileLayer();save();return;}
      if(state.basemap!==value){satelliteInspector.stop();state.basemap=value;setTileLayer();save();}
      else if(window.Pin2MapBasemaps.vectorIds.includes(value))setTileLayer();
    },
    onRoadsChange:enabled=>{
      if(state.basemap!=="satellite")return;
      if(!!state.satelliteRoads!==enabled){state.satelliteRoads=enabled;setTileLayer();save();}
    },
    onReliefChange:enabled=>{
      if(!!state.esriRelief!==enabled){state.esriRelief=enabled;setTileLayer();save();}
    },
    onSatelliteReset:()=>{
      if(state.basemap!=="satellite")return;
      state.satelliteBrightness=120;
      state.satelliteRoads=false;
      setTileLayer();
      save();
    },
    onSatelliteAdjust:(key,value,commit)=>{
      if(state.basemap!=="satellite"||key!=="brightness")return;
      state.satelliteBrightness=value;
      mapAdapter.setSatelliteAppearance({brightness:value});
      if(commit)save();
    }
  });
  const bulkDeleteDialog = new window.Pin2MapBulkDeleteDialog({
    getElement:$,onConfirm:id=>confirmBulkDeletion(id)
  });
  window.Pin2MapPinInfoLabel.renderTemperatureLegend($("settingsWeatherLegend"));
  const projectTags=window.Pin2MapProjectTags;
  const tagPicker=new window.Pin2MapProjectTagPicker({
    document,getTags:(project,query)=>projectTags.list(project,query,{count:false}),getProject:()=>state,
    create:name=>{const tag=projectTags.create(state,uid(),name);save();return tag;}
  });
  let pinTagField=null;
  function makeObjectTagField(id,owner,getObject,getType=()=>"pin"){
    return tagPicker.button(id,button=>{
      const object=getObject();
      if(!object)return;
      tagPicker.show({trigger:button,owner,ids:object.tagIds,name:object.name,
        objectType:window.Pin2MapObjectDialogCore.objectType(getType()),onChange:ids=>{
        if(getObject()!==object)return;
        projectTags.assign(state,object,ids);
        tagPicker.summary(button,object.tagIds);
        if(object!==geometryEditor?.model||!geometryEditor.draft){save();renderMarkers();renderGeometry();}
      }});
    });
  }
  const pinDetails=new window.Pin2MapPinDetails({
    flushProject:()=>void persistence.flushOnHidden(),
    rememberExternalReturn:pin=>{
      const externalPinReturn={id:pin.id,viewport:mapAdapter.getViewport()};
      history.replaceState({...history.state,externalPinReturn},"");
    },
    getElement:$,document,
    onWikipedia:()=>{
      const name=selectedPin()?.name?.trim();if(!name){showNotice("Bitte zuerst einen Pin-Namen eingeben");return;}
      const url="https://de.wikipedia.org/w/index.php?search="+encodeURIComponent(name);
      const link=document.createElement("a");
      link.href=url;link.target="_blank";link.rel="noopener noreferrer";
      link.style.display="none";document.body.appendChild(link);link.click();link.remove();
    },
    onRouteAction:kind=>{
      const pin=selectedPin();if(!pin||!routeSession)return;
      routeSession.endpoint(kind,pin.id);
      showCompletedRoute();
    },
    onChooseEndpoint:async kind=>{
      const pin=selectedPin();if(!pin||!routeSession||!quickRouteDialog)return;
      const navigation=window.Pin2MapQuickMapRoute;
      const position=gpsLocation.currentPosition();
      const choice=await quickRouteDialog.choose(navigation.recentPins(state.pins.filter(item=>item.id!==pin.id)),
        position,{kind,otherEndpoint:true});
      if(!choice||selectedPin()?.id!==pin.id)return;
      let other=choice.pinId&&pinOps.findPin(state,choice.pinId);
      if(choice.useLocation){
        const point=await position;if(!point||selectedPin()?.id!==pin.id)return;
        other=navigation.nearbyPin(state.pins.filter(item=>item.id!==pin.id),point)||gpsLocation.save(point);
      }
      if(!other)return;
      routeSession.endpoints(kind==="start"?other.id:pin.id,kind==="start"?pin.id:other.id);
      showCompletedRoute();
    },
    onWaypointAction:()=>{
      pinNavigation.close();
      const pin=selectedPin();if(!pin||!routeSession)return;
      routeSession.waypoint(pin.id);uiState.clearSelection();renderMarkers();renderPinPanel();
    },
    onLayout:focus=>{
      updatePanelLayout();
      if(focus)requestAnimationFrame(keepSelectedAbovePanel);
    }
  });
  const pinNavigation=new window.Pin2MapPinNavigation({
    document,getElement:$,icons:window.Pin2MapIcons,getPin:selectedPin,
    writeText:value=>navigator.clipboard.writeText(value),
    openExternal:url=>window.location.assign(url),
    onNotice:message=>showNotice(message),
    makeUrl:(mode,pin)=>window.Pin2MapAppleMapsLinks.url(mode,pin)
  });
  const noteEditor=new window.Pin2MapPinNoteEditor({
    getElement:$,document,
    onChange:(value,noteLinks)=>{
      const pin=selectedPin();
      if(pin){pinOps.updateDetails(state,pin.id,{note:value,noteLinks});pinDetails.renderNote(pin);save();renderMarkers();}
    },
    onClose:()=>{updatePanelLayout();}
  });
  const pinEditorActions = new window.Pin2MapPinEditorActions({
    getElement:$,cleanText,
    onNameChange:value=>{
      const p=selectedPin();
      if(p){pinOps.renamePin(state,p.id,value,{cleanText});save();renderMarkers();}
    },
    onLayerChange:id=>{
      const p=selectedPin();if(!p||!layerById(id))return;
      pinOps.assignLayer(state,p.id,id);save();renderLayers();renderMarkers();renderPinPanel();
      if(!layerById(p.layerId).visible)showNotice("Pin liegt jetzt in einer ausgeblendeten Ebene");
    },
    onShowLayer:()=>{
      const p=selectedPin();if(!p)return;
      revealedObjects.clear();
      filterOps.setLayerVisible(state,p.layerId,true);
      save();renderLayers();renderMarkers();renderPinPanel();
    }
  });
  const overlayCoordinator = new window.Pin2MapMapOverlayCoordinator({
    getElement:$,document,searchView,uiShell,basemapMenu,pinInfoMenu,
    getMoveMode:()=>uiState.moveMode,
    getSelectedPinId:()=>uiState.selectedPinId,
    getFavoritesOpen:()=>!!favoritesPanel?.open,
    getAdditionalMenuOpen:()=>!!pinOverlapZoom?.menu||!!featureOverlapZoom?.menu||
      !!noteEditor?.open||mapAdapter?.liveTrackActionsOpen(),
    closeAdditionalMenus:({preserveFocus}={})=>{
      transferController.close();
      mapActionChooser?.close();
      if(preserveFocus!==$("searchInput"))searchTypeMenu?.close();
      gpsLocation?.close();
      mapAdapter?.closeLiveTrackActions();
      platePanel?.close();
      temporaryLayerPicker?.close();
      favoritesPanel?.close();
      geometryEditor?.flush();
      geometryEditor?.close(false);
      pinOverlapZoom?.close();
      featureOverlapZoom?.close();
      pinInfoMenu.close();
      nameLabelMenu.close();
      basemapMenu.close();
      pinNavigation.close();
      tagPicker.close();
      noteEditor.close?.();
      pinLayerPicker.setOpen(false);
    },
    onCancelGeometrySearch:()=>cancelGeometrySearch(),
    onResetPinSelection:()=>{
      if(uiState.selectedPinId!==null){
        uiState.clearSelection();renderMarkers();renderPinPanel();
      }
    },
    onCancelMove:()=>moveController.cancel(),
    onClearSelection:()=>{
      uiState.selectedPinId=null;uiState.moveMode=false;
      renderMarkers();renderPinPanel();updateModeUI();
    }
  });
  function deleteProjectPin(id){
    if(!pinOps.deletePin(state,id))return;
    if(uiState.selectedPinId===id)uiState.clearSelection();
    save();renderMarkers();renderLayers();renderPinPanel();updateModeUI();showNotice("Pin gelöscht");
  }
  const pinDeleteDialog = new window.Pin2MapPinDeleteDialog({
    getElement:$,
    getSelectedPinId:()=>selectedPin()?.id??null,
    onConfirm:deleteProjectPin
  });
  const pinSession = new window.Pin2MapPinSession({
    getProject:()=>state,getSelectedPinId:()=>uiState.selectedPinId,
    uiState,pinOps,privateLayerId:PRIVATE_ID,createId:uid,
    validatePosition:projectModel.position,cleanText,getLayer:layerById,
    overlays:overlayCoordinator,cancelMove:()=>moveController.cancel(),
    onModeChange:()=>updateModeUI(),
    onRenderMarkers:()=>renderMarkers(),onRenderLayers:()=>renderLayers(),
    onRenderPanel:()=>renderPinPanel(),
    scheduleSelectionLayout:()=>requestAnimationFrame(keepSelectedAbovePanel),
    onSave:()=>save(),onNotice:message=>showNotice(message)
  });
  const layerCreation = new window.Pin2MapLayerCreation({
    getProject:()=>state,operations:layerOps,
    askName:defaultName=>prompt("Name der neuen Ebene:",defaultName),
    createId:uid,cleanText,colors:COLORS,
    onNotice:message=>showNotice(message),onRender:()=>renderLayers(),onSave:()=>save()
  });
  const searchPinTransfer = new window.Pin2MapSearchPinTransfer({
    searchView,titleOf:placeDomain.pinName,addressOf:placeDomain.fullAddress,
    addPin:(lat,lng,name,address,categoryId)=>previewPin(lat,lng,name,"search",address,categoryId),mapPort:{
      getViewport:()=>mapAdapter.getViewport(),
      containsPoint:point=>mapAdapter.containsPoint(point),
      setView:(view,options)=>{liveGps?.pause();mapAdapter.setView(view,options);}
    },
    onLayout:()=>requestAnimationFrame(keepSelectedAbovePanel),
    isPrivateLayerVisible:()=>layerById(PRIVATE_ID).visible,
    onRenderMarkers:()=>renderMarkers(),
  });
  const projectTransfer=window.Pin2MapProjectNoteTransfer||window.Pin2MapProjectTransfer;
  const fileDomain=window.Pin2MapProjectFileSync;
  const fileTransfer=window.Pin2MapProjectFileTransfer;
  const fileTracking=new fileTransfer.ProjectFileTracking(uid);
  const fileSession=new window.Pin2MapProjectFileSession({
    transfer:projectTransfer,tracker:fileTracking,createId:uid,
    getProject:()=>state,getStore:()=>projectStore,transact:callback=>persistence.transactProject(callback),
    apply:project=>{state=project;},defaults
  });
  const encodeProjectFile=(subset,scope,firstName)=>{
    const source=fileTracking.capture(state);
    const at=fileTracking.clock();
    const project=firstName?fileDomain.track(source,{...source,projectName:firstName},uid,at):source;
    return {content:fileTransfer.encode(project,scope.kind==="full"?project:subset,scope,uid),at};
  };
  const transferSession=new window.Pin2MapProjectTransferSession({
    transfer:projectTransfer,defaults,
    repairPrivate:project=>window.Pin2MapLayerPalette.repairPrivate(project),
    ensureFeatures:project=>projectFeatures.ensure(project),
    cleanupSearch:project=>placeSearch.cleanup(project),
    getProject:()=>state,setProject:project=>{state=project;state.allowGeocode=true;},
    getStore:()=>projectStore,writeProject:()=>persistence.writeNow()
  });
  const obsidianPreferences={vault:"pin2map-obsidian-vault-v1",folder:"pin2map-obsidian-folder-v1"};
  const readObsidian=()=>Object.fromEntries(Object.entries(obsidianPreferences).map(([field,key])=>{
    try{return [field,appStorage.readPreference(key)||""];}catch{return [field,""];}
  }));
  const standaloneIpad=(/iPad/.test(navigator.userAgent)||
    navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1)&&
    (navigator.standalone===true||window.matchMedia("(display-mode: standalone)").matches);
  const notesExport=new window.Pin2MapPinNotesExport({
    getElement:$,document,icons:window.Pin2MapIcons,fixedSurface:standaloneIpad,
    getProject:(visible,layerId)=>transferController.getExportProject(visible,layerId),onOpenObject:openNoteObject,onReturn:restoreNotesMapView,
    updateNote:(type,id,note)=>{
      if(type!=="pin"){saveGeometry(type,id,{note});return;}
      if(pinOps.updateDetails(state,id,{note})){save();renderMarkers();renderPinPanel();}
    },
    writeClipboard:text=>navigator.clipboard.writeText(text),
    download:(text,name)=>transferController.download(text,"txt","text/plain;charset=utf-8",name),
    getObsidian:readObsidian,openObsidian:url=>{location.href=url;}
  });
  const transferController=new window.Pin2MapProjectTransferController({
    getElement:$,document,fixedSurface:standaloneIpad,openNotes:(project,options)=>notesExport.open(project,options),transfer:projectTransfer,
    session:transferSession,fileSession,encodeFile:encodeProjectFile,
    applyExportName:(project,at)=>fileTracking.capture(project,at),
    getProject:()=>state,getObsidian:readObsidian,
    filterPins:(pin,project)=>pinFilter.isVisible(pin,project.layers,currentPinFilter),
    getMapObjectMode:()=>mapObjectMode,
    onCloseOtherMenus:()=>closeAllMapMenus(),
    onSave:()=>persistence.writeNow(),
    onApplied:(project,choice,previousPinCount,importedTracks)=>{
      if(notesMapView){
        notesMapView=null;
        notesSpotlight?.setActive(false);
        notesExport.cancelVisit();
      }
      clearImportSpotlight();
      uiState.clearSelection();uiState.moveMode=false;
      setTileLayer();
      const importPins=choice==="add"||choice==="obsidian"
        ?project.pins.slice(previousPinCount):[];
      if((importPins.length||importedTracks.length)&&objectSearchController.view){
        endObjectSearch();
        searchTypeMenu.exitSearchMode();
      }
      if(importedTracks.length){
        revealedObjects.clear();
        for(const track of importedTracks)revealedObjects.add("tracks:"+track.id);
        activeTrackId=importedTracks.length===1?importedTracks[0].id:null;
        liveGps?.pause();
        mapAdapter.fitBounds(importedTracks.flatMap(track=>track.chains.flat()),{
          paddingTopLeft:[55,90],paddingBottomRight:[55,55],maxZoom:15,animate:false
        });
        persistViewport();
      }else if(choice!=="sync"&&!fitVisiblePins({pins:importPins,layers:project.layers,pinFilter,mapPort:mapAdapter,onFit:persistViewport})){
        mapAdapter.setView({center:{lat:state.viewport.lat,lng:state.viewport.lng},
          zoom:state.viewport.zoom},{animate:false});
      }
      if(choice==="sync"||choice==="migrate"||choice==="replace"){
        restoreProjectRoute();
      }else if(!project.activeRouting){
        routeSession?.clear();
      }
      renderLayers();renderMarkers();renderGeometry();renderPinPanel();renderRouteGuides();updateLabelButton();
      favoritesController.sync();
      if(importPins.length){
        importedPinIds=new Set(importPins.map(pin=>pin.id));
        importSpotlight.setActive(true);
        importSpotlightTimer=setTimeout(clearImportSpotlight,choice==="obsidian"?15000:10000);
      }
    },
    onNotice:message=>showNotice(message),
    onError:(message,error)=>console.warn(message,error)
  });
  let restoringProjectRoute=false;
  function restoreProjectRoute(){
    if(!routeSession)return;
    const active=state.activeRouting;
    restoringProjectRoute=true;
    try{
      if(active?.plan)routeSession.restoreSet({...active,views:active.views||[]},{calculate:false});
      else routeSession.clear();
    }finally{restoringProjectRoute=false;}
  }
  const anyMapMenuOpen=()=>overlayCoordinator.isAnyMapMenuOpen();
  const dismissMapTap=()=>{
    if(!anyMapMenuOpen())return false;
    closeAllMapMenus();
    return true;
  };
  const closeAllMapMenus=()=>overlayCoordinator.closeMapMenus();
  const mapClickCoordinator = new window.Pin2MapMapClickCoordinator({
    isMoveMode:()=>uiState.moveMode||temporaryMove.isActive(),
    previewMove:position=>temporaryMove.isActive()?temporaryMove.previewAt(position):moveController.previewAt(position),
    isSuppressed:()=>gestures.isSuppressed(),
    onTargetAccepted:()=>{
      moveGuide.stop();
      markerView.setRelocationSource(null);
      updateModeUI();
    },
    onOrdinaryClick:position=>{
      clearSearchObject();
      if(gestures.consumeDismissedTap())return;
      if(dismissMapTap())return;
      cancelGeometrySearch();
      const rect=mapAdapter.getContainer().getBoundingClientRect();
      const xy=mapAdapter.project(position);
      mapActionChooser.open(position,{x:rect.left+xy.x,y:rect.top+xy.y});
    }
  });
  const mapOverlayLayout = new window.Pin2MapMapOverlayLayoutCoordinator({
    stableFrame:standaloneIpad?$("app"):null,
    mapPort:{
      on:(event,handler)=>mapAdapter.on(event,handler),
      off:(event,handler)=>mapAdapter.off?.(event,handler),
      invalidateSize:()=>mapAdapter.invalidateSize()
    },
    windowPort:window,
    getPin:()=>selectedPin(),isMoving:()=>uiState.moveMode,
    isMarkerPressActive:()=>gestures.isMarkerPressActive(),
    panelPositioner:{
      layout:options=>panelPositioner?.layout(options),
      keepVisibleAtOpen:options=>panelPositioner?.keepVisibleAtOpen(options)
    },
    movePreview:{positionBar:()=>moveView.positionBar()},
    onGeometryLayout:()=>{
      positionNotesReturn();
      if(!geometryEditor?.model)return;
      const item=geometryEditor.model;
      const target=item.kind==="track"&&!geometryEditor.draft?
        {position:geometryEditor.trackAnchor}:geometryEditor.type==="river"?
        mapAdapter.getRiverLabelTargets().find(t=>t.id===item.id):
        mapAdapter.getAreaLabelTargets().find(t=>t.id===item.id);
      if(!target?.position)return;
      const rect=mapAdapter.getContainer().getBoundingClientRect();
      const xy=mapAdapter.project(target.position);
      const center=geometryEditor.trackCenter;
      geometryEditor.reposition({x:rect.left+xy.x,y:rect.top+xy.y,
        centerX:center?rect.left+mapAdapter.project(center).x:undefined,
        labelBottom:target.rects?.[0]?.bottom});
    },
    onPersistViewport:()=>persistViewport(),onRenderMarkers:()=>renderMarkers(),
    requestFrame:callback=>requestAnimationFrame(callback),
    cancelFrame:id=>cancelAnimationFrame(id)
  });
  const showNotice = message => uiShell.showNotice(message);
  const appStorage=new window.Pin2MapAppStorage({
    scope:window.Pin2MapIndexedDBProjectStore.cacheScope,pathname:location.pathname,
    getStorage:()=>window.localStorage,caches:window.caches,getStore:()=>projectStore,
    worker:async()=>{
      const registration=await navigator.serviceWorker?.getRegistration();
      const expected=new URL("./sw.js",location.href);
      if(!registration?.active||registration.scope!==new URL("./",location.href).href)return null;
      const script=new URL(registration.active.scriptURL);
      return script.origin===expected.origin&&script.pathname===expected.pathname?registration.active:null;
    },
    MessageChannel:window.MessageChannel,BroadcastChannel:window.BroadcastChannel,
    onPeerReset:()=>{
      if(persistence.hasPendingProject)appLifecycle.showStorageWarning("Die lokalen Daten wurden in einem anderen Tab gelöscht. Sichere die Änderungen in diesem Tab vor dem Neuladen.");
      else location.reload();
    }
  });
  const persistence = new window.Pin2MapProjectPersistence({
    getProject:()=>state,getStore:()=>projectStore,prepareProject:project=>fileTracking.capture(project),
    onError:(_message,error)=>{
      const conflict=error?.code==="PROJECT_REVISION_CONFLICT";
      appLifecycle.showStorageWarning(conflict
        ?"Ein anderer Tab hat dieses Projekt gespeichert. Sichere den Stand dieses Tabs vor dem Neuladen."
        :"Lokales Speichern fehlgeschlagen. Die Änderungen sind noch offen.",!conflict&&Boolean(projectStore));
    },
    onRecovered:()=>appLifecycle.hideStorageWarning(),
    onProjectSaved:()=>window.Pin2MapSyncTestAutoSend?.projectSaved()
  });
  if(window.Pin2MapSyncTestAutoSend){
    window.Pin2MapSyncTestAutoSend.hasPendingProject=()=>persistence.hasPendingProject;
    window.Pin2MapSyncTestAutoSend.applyPinChanges=async candidate=>{
      if(!projectStore||!mapAdapter||persistence.hasPendingProject||
        uiState.moveMode||temporaryMove.isActive()||notesMapView||
        !$("pinPanel").classList.contains("hidden")||document.querySelector("dialog[open]"))return false;
      const changes=candidate.pinChanges;
      if(!changes.length||changes.some(({id,previous,pin,positionChanged})=>{
        const local=pinOps.findPin(state,id);
        if(!previous)return Boolean(local)||!state.layers.some(layer=>layer.id===pin.layerId);
        return local?.name!==previous.name||local.lat!==previous.lat||local.lng!==previous.lng||
          (positionChanged&&routeSession?.plan.ids().includes(id));
      }))return false;
      const app=$("app");
      if(app.inert)return false;
      app.inert=true;
      try{
        await candidate.confirm(projectStore);
        for(const {id,previous,pin} of changes){
          if(!previous)state.pins.push(pin);
          else{
            const index=state.pins.findIndex(local=>local.id===id);
            if(index!==-1)state.pins[index]={...pin,...(state.pins[index].tagIds?{tagIds:state.pins[index].tagIds}:{})};
          }
        }
        renderLayers();
        renderMarkers();
        if(objectSearchController.view)refreshObjectSearch();
        searchTypeMenu?.render(searchTypeMenu.body.scrollTop);
        return true;
      }finally{app.inert=false;}
    };
  }
  // Project mutations re-evaluate the live search without moving the map.
  // The microtask runs after the caller has completed its object update.
  const save = () => {
    persistence.save();
    routeSession?.pinsChanged();
    if(objectSearchController.view||searchTypeMenu?.open)queueMicrotask(()=>{
      if(objectSearchController.view)refreshObjectSearch();
      searchTypeMenu?.updateCriteria();
      if(searchTypeMenu?.open)searchTypeMenu.render(searchTypeMenu.body.scrollTop);
    });
  };
  const dbWrite = () => persistence.writeNow();
  function persistViewport() {
    if(mapAdapter.navigationOrigin)return;
    if(notesMapView||searchTypeMenu?.previewing)return;
    persistence.saveViewport(mapAdapter.getPersistableViewport());
  }
  const mapHistoryController=new window.Pin2MapMapViewHistoryController({
    History:window.Pin2MapMapViewHistory.MapViewHistory,
    mapPort:{
      getViewport:()=>searchTypeMenu?.previewing?
        searchTypeMenu.origin.persistableViewport:mapAdapter.getPersistableViewport(),
      setView:(view,options)=>mapAdapter.setView(view,options),
      updateZoomHistory:availability=>mapAdapter.updateZoomHistory(availability),
      addZoomControls:handlers=>mapAdapter.addZoomControls(handlers),
      onMoveEnd:handler=>mapAdapter.on("moveend zoomend",()=>{if(!mapAdapter.navigationOrigin&&!notesMapView&&!searchTypeMenu?.previewing)handler();})
    },
    loadHistory:()=>projectStore?.loadViewHistory(),
    saveHistory:value=>projectStore?.saveViewHistory(value),
    onNotice:message=>showNotice(message),
    onFitAll:()=>fitAllPins(),
    onBeforeNavigate:()=>{pinOverlapZoom?.close();overlayCoordinator.closeAll();},
    onPersistViewport:()=>persistViewport(),
    setTimer:(callback,delay)=>setTimeout(callback,delay),
    clearTimer:id=>clearTimeout(id)
  });
  function flushHistoryRecord(){mapHistoryController.flush();}
  function navigateMapHistory(direction){mapHistoryController.navigate(direction);}
  const favoritesController=new window.Pin2MapMapFavoritesController({
    document,getElement:$,icons:window.Pin2MapIcons,
    Panel:window.Pin2MapMapFavoritesPanel,favorites,
    getProject:()=>state,
    getVisiblePins:()=>pinFilter.visiblePins(state.pins,state.layers,currentPinFilter),
    mapPort:{
      getSize:()=>mapAdapter.getSize(),
      getViewport:()=>mapAdapter.getViewport(),
      project:pin=>mapAdapter.project(pin),
      setView:(viewport,options)=>mapAdapter.setView(viewport,options)
    },
    onSave:()=>save(),
    onRenderProject:()=>{
      syncPinInfoDisplay();
      renderLayers();renderMarkers();renderGeometry();renderPinPanel();updateLabelButton();
      if(routeMapView?.snapshot?.mode==="transit")routeMapView.render(routeMapView.snapshot);
    },
    onStopSatellite:()=>satelliteInspector.stop(),
    onSetBasemap:()=>setTileLayer(),
    onFlushHistory:()=>flushHistoryRecord(),
    onPersistViewport:()=>persistViewport(),
    onBeforeOpen:()=>{overlayCoordinator.closeAll();pinInfoMenu.close();pinOverlapZoom.close();},
    getSearch:()=>{
      try{return appStorage.readPreference("pin2map-favorites-search-v1")||"";}
      catch(_){return "";}
    },
    onSearchChange:value=>{
      try{
        appStorage.writePreference("pin2map-favorites-search-v1",value||null);
      }catch(_){}
    }
  });
  let offlineMaps;
  function setTileLayer() {
    const local=offlineMaps?.current||null;
    mapAdapter.setBasemap(state.basemap,{
      local,offlineCatalog:offlineMaps?.manager&&((style)=>offlineMaps.manager.catalog(style)),
      esriRelief:!!state.esriRelief,
      satelliteBrightness:state.satelliteBrightness,
      satelliteRoads:!!state.satelliteRoads,
      onBasemapError:()=>showNotice(local?"Für diesen Ausschnitt fehlen lokale Kartenressourcen, oder die Offline-Karte konnte nicht geladen werden.":
        "OpenFreeMap · Kartendetails fehlen.")
    });
    basemapMenu.render(state.basemap,!!state.esriRelief,{
      brightness:state.satelliteBrightness,roads:!!state.satelliteRoads
    });
  }
  let mapObjectMode="all";
  const objectPresentation=new window.Pin2MapProjectObjectPresentation({
    getProject:()=>state,getNoteMapView:()=>notesMapView,getMapObjectMode:()=>mapObjectMode,
    getRevealedIds:()=>revealedObjects,
    getSearchView:()=>objectSearchController.view,
    getPinFilter:project=>pinFilter.visiblePins(project.pins,project.layers,currentPinFilter),
    getSelectedPinId:()=>uiState.selectedPinId,
    getTemporaryInfoPin:()=>temporaryInfoPin,
    getFlashIds:activeFlashIds,
    getRoutingPinIds:()=>{
      if(!mapViewControls.readHideRoutingPins())return null;
      const route=routeSession?.snapshot();
      return route?.ready?
        new Set(window.Pin2MapPinMarkerView.routeRoles(route).keys()):null;
    },
    mapPort:{
      renderProjectGeometry:options=>mapAdapter?.renderProjectGeometry?.({...options,
        flashElapsed:key=>recentObjectFlash.elapsed(key),activeTrackId,
        ignoreTrackClick:()=>gestures.suppressRetargetedMarkerClick(),
        isTrackPressActive:()=>gestures.isMarkerPressActive(),
        onTrackPress:(element,id,getPosition,onTap,onRelease)=>gestures.attachTrackLongPress(element,id,getPosition,onTap,onRelease)}),
      setTemporaryPinInfo:markup=>mapAdapter?.setTemporaryPinInfo?.(markup)
    },
    getMarkerView:()=>markerView,
    pinInfoService,
    getPinInfoMarkup:info=>window.Pin2MapPinInfoLabel.labelMarkup(info,{
      getIconSvg:name=>window.Pin2MapIcons.svg(name,document).outerHTML
    }),
    onAreaLabel:(area,point)=>openGeometryEditor("area",area,point),
    onRiverLine:(river,point)=>openGeometryEditor("river",river,point),
    getAreaOverlapHandler:()=>featureOverlapZoom?.handleTap.bind(featureOverlapZoom)
  });
  function renderGeometry(){objectPresentation.renderGeometry();}
  function noteGeometryTarget(type,id){
    return (type==="river"?mapAdapter.getRiverLabelTargets():mapAdapter.getAreaLabelTargets())
      .find(target=>target.id===id);
  }
  function openNoteObject(type,id){
    const item=(type==="pin"?state.pins:type==="river"?state.rivers:state.areas)?.find(entry=>entry.id===id);
    if(!item)return false;
    flushHistoryRecord();
    const viewport=mapAdapter.getViewport();
    notesMapView={type,id,viewport};
    clearImportSpotlight();
    objectSearchSpotlight?.setActive(false);
    const maxZoom=state.basemap==="topo"?17:19;
    if(type==="pin"){
      const {zoom,conflicts}=window.Pin2MapPinOverlapZoom.focusPinZoom(
        item,markerView.visiblePins(),viewport.zoom,maxZoom,(pin,z)=>mapAdapter.projectAtZoom(pin,z));
      notesMapView.hiddenPins=new Set(conflicts.map(pin=>pin.id));
      mapAdapter.setView({center:{lat:item.lat,lng:item.lng},zoom},{animate:false});
      renderGeometry();
      selectPin(id);
      notesSpotlight.setActive(true);
    }else{
      if(type==="area")notesMapView.hiddenAreas=mapAdapter.overlappingAreas(item,state.areas);
      renderGeometry();
      mapAdapter.fitGeometry(item,{maxZoom});
      openGeometryEditor(type,item,noteGeometryTarget(type,id)?.position||mapAdapter.getViewport().center);
    }
    scheduleMapOverlayUpdate();
    return true;
  }
  function restoreNotesMapView(){
    closeAllMapMenus();
    if(!notesMapView)return;
    const {viewport}=notesMapView;
    notesMapView=null;
    notesSpotlight?.setActive(false);
    mapAdapter.setView(viewport,{animate:false});
    renderGeometry();
    renderMarkers();
    const search=objectSearchController.view;
    objectSearchSpotlight?.setActive(!!search?.matches.length&&!search.onlyHits);
  }

  function positionNotesReturn(){
    const visit=notesExport.excursion;
    if(!visit)return;
    const {type,id}=visit;
    const target=type==="pin"?markerView.hitTargets({ids:new Set([id]),includeLabels:false})[0]:
      noteGeometryTarget(type,id);
    const fallback=type==="pin"?pinOps.findPin(state,id):mapAdapter.getViewport().center;
    const rect=mapAdapter.getContainer().getBoundingClientRect();
    const position=target?.position||fallback;
    const xy=position?mapAdapter.project(position):{x:rect.width/2,y:rect.height/2};
    notesExport.positionReturn({x:rect.left+xy.x,y:rect.top+xy.y,labelBottom:target?.rects?.[0]?.bottom},rect);
  }
  function openGeometryEditor(type,item,position){
    clearSearchObject();
    if(!geometryEditor)return;
    closeAllMapMenus();
    const xy=mapAdapter.project(position);
    const rect=mapAdapter.getContainer().getBoundingClientRect();
    const label=type==="area"?mapAdapter.getAreaLabelTargets().find(target=>target.id===item.id):null;
    geometryEditor.show(type,item,state.layers,{
      x:rect.left+xy.x,y:rect.top+xy.y,labelBottom:label?.rects[0]?.bottom
    },{showFit:!notesMapView});
    const nextTrackId=item.kind==="track"?item.id:null;
    if(activeTrackId!==nextTrackId){activeTrackId=nextTrackId;renderGeometry();}
    if(nextTrackId){
      const size=geometryEditor.panel.getBoundingClientRect();
      const layout=mapAdapter.makeTrackDialogRoom(item,position,size);
      geometryEditor.trackAnchor=layout.anchor;
      geometryEditor.trackCenter=layout.center;
    }
    scheduleMapOverlayUpdate();
  }
  const geometryMutations=new window.Pin2MapGeometryMutationSession({
    features:projectFeatures,getProject:()=>state,
    now:()=>new Date().toISOString(),
    onSave:()=>save(),onRender:()=>renderGeometry(),
    onNotice:message=>showNotice(message)
  });
  function saveGeometry(type,id,patch){return geometryMutations.change(type,id,patch);}
  function deleteGeometry(type,id){
    if(activeTrackId===id)activeTrackId=null;
    geometryMutations.remove(type,id);
  }
  function renderMarkers(){
    objectPresentation.renderMarkers();
  }
  function renderPinInfoLabels(){
    renderMarkers();
    if(selectedPin())scheduleMapOverlayUpdate();
  }
  function renderTemporaryPinInfo(){objectPresentation.renderTemporaryPinInfo();}
  function deleteLayerOrPrivatePins(id) {
    const info=layerOps.deletionInfo(state,id,PRIVATE_ID);
    if(!info)return;
    if(!info.allowed){showNotice("Keine privaten Pins vorhanden");return;}
    bulkDeleteDialog.show(id,info);
  }
  const layerDeletion=new window.Pin2MapLayerDeletionSession({
    operations:layerOps,getProject:()=>state,privateId:PRIVATE_ID,
    onRemovedPins:ids=>{
      if(uiState.selectedPinId&&ids.includes(uiState.selectedPinId))uiState.selectedPinId=null;
    },
    onSave:()=>save(),
    onRender:()=>{renderLayers();renderMarkers();renderGeometry();renderPinPanel();},
    onNotice:message=>showNotice(message)
  });
  function confirmBulkDeletion(id){layerDeletion.confirm(id);}
  function renderLayers(){
    layerView.render({
      layers:state.layers,
      counts:pinFilter.countByLayer(state.pins,state.layers),
      selectedLayerId:selectedPin()?.layerId??null,
      routingSets:state.routingSets??[],
      geometryCounts:Object.fromEntries(state.layers.map(layer=>{
        const areas=(state.areas||[]).filter(x=>x.layerId===layer.id);
        const rivers=(state.rivers||[]).filter(x=>x.layerId===layer.id);
        const counts={areas:0,waters:0,tracks:0};
        for(const area of areas)counts[pinFilter.objectKind("areas",area)]++;
        for(const river of rivers)counts[pinFilter.objectKind("rivers",river)]++;
        return [layer.id,counts];
      }))
    });
    mapViewControls.updateObjectWarning();
  }
  const updatePanelLayout = ()=>mapOverlayLayout.layout();
  const scheduleMapOverlayUpdate = ()=>mapOverlayLayout.schedule();
  const keepSelectedAbovePanel = ()=>mapOverlayLayout.keepVisibleAtOpen();
  function fitAllPins(){
    flushHistoryRecord();
    const river=temporarySearchEntry?.kind==="river"?temporarySearchEntry:
      geometryEditor?.type==="river"?geometryEditor.model:null;
    if(river){
      mapAdapter.fitGeometry(river,{maxZoom:null});
      return;
    }
    if(routeMapView?.fit())return;
    if(objectSearchController.view){
      fitObjectSearchMatches(objectSearchController.view.matches);
      return;
    }
    fitVisiblePins({
      pins:state.pins,layers:state.layers,filter:currentPinFilter,
      pinFilter,mapPort:mapAdapter,onEmpty:()=>showNotice("Keine sichtbaren Pins vorhanden"),
      onFit:updatePanelLayout
    });
  }
  // Pin presentation, selection, search-hit and overlap priorities are owned
  // by one UI coordinator. app.js supplies only the active use-case ports.
  const pinSelection=new window.Pin2MapPinSelectionController({
    getPin:selectedPin,getLayer:layerById,getLayers:()=>state.layers,
    getMoveMode:()=>uiState.moveMode,getSelectedId:()=>uiState.selectedPinId,
    getSearchIds:()=>objectSearchController.view?.ids,
    isSatelliteActive:()=>satelliteInspector.isActive(),
    getVisiblePins:()=>markerView.visiblePins(),
    getPinOverlap:()=>pinOverlapZoom,getFeatureOverlap:()=>featureOverlapZoom,
    closeMapMenus:closeAllMapMenus,selectPinUseCase:id=>{
      if(id){
        clearSearchObject();
        if(activeTrackId){activeTrackId=null;renderGeometry();}
      }
      return pinSession.select(id);
    },
    takeGpsFocusId:id=>{
      if(id!==pendingNewGpsPinId)return false;
      pendingNewGpsPinId=null;return true;
    },
    scheduleFrame:callback=>requestAnimationFrame(callback),getElement:$,
    renderEditor:options=>pinEditorView.render(options),
    renderDetails:pin=>pinDetails.render(pin),
    renderNavigation:pin=>pinNavigation.render(pin),
    renderGpxActions:()=>{},
    renderLayerPicker:options=>pinLayerPicker.render(options),
    closeLayerPicker:()=>pinLayerPicker.setOpen(false),
    onLayout:()=>updatePanelLayout()
  });
  function renderPinPanel(){
    pinSelection.render();
    const pin=selectedPin();
    if(pinTagField)tagPicker.summary(pinTagField,pin?.tagIds);
    routePanel?.syncPinButtons(pin);
    if(!pin)routeMapView?.resumeFit();
  }
  function selectPin(id){pinSelection.select(id);}
  function showCompletedRoute(){
    if(!routeSession.snapshot().ready)return;
    if(routePanel.isOpen()&&selectedPin())closeAllMapMenus();
    routePanel.setVisible(true);
  }
  function handleMarkerTap(id){pinSelection.handleMarkerTap(id);}
  function updateModeUI() {
    const picking=(uiState.moveMode||temporaryMove.isActive())&&!moveView.current();
    document.body.classList.toggle("pin-relocation-picking",picking);
    mapAdapter.getContainer().style.cursor = picking ? "crosshair" : "";
  }
  const lookupPinAddress=window.Pin2MapManualPinLocality.savedAddressLookup({geocoder,allowed:()=>state.allowGeocode});
  const addressRequests=new WeakMap();
  function enrichPinAddress(pin,entry=null){
    if(!pin||(pin.address&&!entry?.autoNamed)||!state.allowGeocode)return;
    const project=state,point={lat:pin.lat,lng:pin.lng},request={};
    addressRequests.set(pin,request);
    const current=()=>state===project&&pinOps.findPin(project,pin.id)===pin&&
      pin.lat===point.lat&&pin.lng===point.lng&&addressRequests.get(pin)===request;
    const needsLocality=()=>!!entry?.autoNamed&&pin.name==="Neuer Pin";
    void lookupPinAddress(point,current,result=>{
      const address=!pin.address&&placeDomain.fullAddress(result);
      if(address)pin.address=address;
      const name=needsLocality()&&placeDomain.pinLocalityName(result,{mapZoom:entry.mapZoom,point});
      if(name)pinOps.renamePin(project,pin.id,name,{cleanText});
      if(address||name){save();renderMarkers();renderPinPanel();}
    },{needsLocality,localityZoom:Math.max(13,placeDomain.reversePlaceZoom(entry?.mapZoom))});
  }
  // Reuse the same preview/guide as the saved-pin workflow; only the
  // transient target state belongs to this dedicated controller.
  const temporaryMove=new window.Pin2MapTemporaryObjectMoveController({
    getMoveMode:()=>uiState.moveMode,
    getPreview:()=>moveView,getGuide:()=>moveGuide,
    closeLayerPicker:()=>temporaryLayerPicker?.close(),
    closePlatePanel:()=>platePanel?.close(),
    updateModeUI:()=>updateModeUI(),
    validatePosition:projectModel.position,
    getZoom:()=>mapAdapter.getViewport().zoom,
    accept:entry=>acceptProjectObject(entry)
  });
  const objectCreation=window.Pin2MapObjectCreationService({
    pinOperations:pinOps,projectFeatures,
    validatePosition:projectModel.position,cleanText,newId:uid
  });
  function revealIfHidden(type,object){
    const layer=state.layers.find(item=>item.id===object.layerId);
    if(!layer)return;
    const visibilityType=pinFilter.objectKind(type,object);
    const key=type+":"+object.id,view=objectSearchController.view;
    if(!layer.visible||!pinFilter.showsObject(layer,visibilityType)||
      mapObjectMode!=="all"&&mapObjectMode!==type||view?.onlyHits&&!view.ids.has(key))
      revealedObjects.add(key);
  }

  async function acceptTemporaryObject(entry,layerId){
    if(temporarySearchEntry!==entry||!layerById(layerId))return;
    const matches=window.Pin2MapObjectDuplicates.matches(state,entry);
    if(matches.length){
      for(const {type,object} of matches)revealIfHidden(type,object);
      renderMarkers();renderGeometry();
      const choice=await duplicateDialog.choose(matches,layerById);
      if(!choice||temporarySearchEntry!==entry||!layerById(layerId))return;
      if(choice!=="new"){
        clearObjectPreview();
        const {type,object}=choice;
        if(type==="pins")selectPin(object.id);
        else{
          const editorType=type==="rivers"?"river":"area";
          const position=noteGeometryTarget(editorType,object.id)?.position;
          if(position)openGeometryEditor(editorType,object,position);
          else{
            mapAdapter.fitGeometry(object);
            const target=noteGeometryTarget(editorType,object.id)?.position||mapAdapter.getViewport().center;
            openGeometryEditor(editorType,object,target);
          }
        }
        return;
      }
    }
    if(objectAcceptance.accept(entry,layerId)){
      const order=[layerId,...readTemporaryLayerOrder().filter(id=>id!==layerId)].slice(0,100);
      try{appStorage.writePreference("pin2map-temporary-layer-order-v1",JSON.stringify(order));}catch{}
    }
  }

  const objectAcceptance=new window.Pin2MapObjectAcceptanceController({
    service:objectCreation,getProject:()=>state,getLayer:layerById,privateId:PRIVATE_ID,
    clearPrevious:()=>clearObjectPreview(),
    clearSelection:()=>{uiState.clearSelection();geometryEditor?.close(false);renderPinPanel();},
    onSetGpsPin:id=>{pendingNewGpsPinId=id;},
    onCreated:(object,entry)=>{
      if(entry.kind==="point")revealIfHidden("pins",object);
      else if(entry.kind==="river")revealIfHidden("rivers",object);
      else revealIfHidden(object.kind==="lake"?"lakes":"areas",object);
    },
    onCurrentPin:entry=>enrichPinAddress(pinOps.findPin(state,entry.savedId),entry),
    onFlash:(type,id)=>flashNewObject(type,id),
    onMapPoint:point=>mapAdapter.setView({
      center:point,zoom:Math.max(mapAdapter.getViewport().zoom,12)
    },{animate:false}),
    onMapGeometry:created=>mapAdapter.fitGeometry(created),
    onSave:()=>save(),
    onRender:()=>{renderLayers();renderMarkers();renderGeometry();},
    onNotice:message=>showNotice(message),
    onPersist:()=>dbWrite()
  });
  // Quick routing creates its endpoint records as part of the routing action.
  const acceptProjectObject=entry=>objectAcceptance.accept(entry);
  const pinEntry=new window.Pin2MapPinEntryCoordinator({
    closeMapMenus:()=>closeAllMapMenus(),
    getMapZoom:()=>mapAdapter.getViewport().zoom,
    accept:entry=>acceptProjectObject(entry)
  });
  function addPin(lat,lng,name,source="search",address=""){return pinEntry.create(lat,lng,name,source,address);}
  function previewPin(lat,lng,name,source="search",address="",categoryId){
    const point=projectModel.position(lat,lng);
    if(!point)return null;
    closeAllMapMenus();
    return showTemporaryObject({kind:"point",point,source,address,categoryId,
      name,label:name||"Neuer Pin",autoNamed:source==="map"&&!name,
      mapZoom:mapAdapter.getViewport().zoom,preserveViewport:source==="map"||source==="gps"});
  }
  function commitPin(lat,lng,name){return pinSession.add(lat,lng,name);}

  const geometrySearch=new window.Pin2MapGeometrySearchController({
    getElement:$,getState:()=>state,getMap:()=>mapAdapter,
    areaFinder,riverFinder,riverGeometry,plateSearch,
    cancelPlace:()=>searchForm.cancel(),hideResults:()=>searchView.hide(),
    showResults:(rows,options)=>searchView.show(rows,options),
    message:text=>searchView.message(text),
    showObjectPreview:entry=>showTemporaryObject(entry),
    showPlatePreview:entry=>showTemporaryObject(entry),
    createCategoryPin:(point,name,categoryId)=>previewPin(point.lat,point.lng,name,"map","",categoryId),
    clearObjectPreview:()=>clearObjectPreview(),
    showNotice:message=>showNotice(message)
  });
  const cancelGeometrySearch=()=>geometrySearch.cancelGeometrySearch();
  const chooseGeometryResult=(result,action)=>geometrySearch.chooseGeometryResult(result,action);
  const findAreaAt=point=>geometrySearch.findAreaAt(point);
  const showPlateSelection=result=>geometrySearch.showPlateSelection(result);
  const choosePlateResult=entry=>geometrySearch.choosePlateResult(entry);
  function readTemporaryLayerOrder(){
    try{
      const order=JSON.parse(appStorage.readPreference("pin2map-temporary-layer-order-v1")||"[]");
      return Array.isArray(order)?order:[];
    }catch{return [];}
  }
  function showTemporaryObject(source){
    clearObjectPreview();
    uiState.clearSelection();geometryEditor?.close(false);renderPinPanel();
    const entry={...source};
    temporarySearchEntry=entry;
    const showPrompt=position=>platePanel.show(entry,position);
    if(!entry.preserveViewport)liveGps?.pause();
    if(entry.kind==="point")mapAdapter.showTemporaryPin(entry,showPrompt);
    else if(entry.kind==="river")mapAdapter.showTemporaryRiver(entry,showPrompt);
    else mapAdapter.showTemporaryPlateArea(entry,showPrompt);
    refreshTemporaryLabels();
    return entry;
  }
  function refreshTemporaryLabels(){
    const entry=temporarySearchEntry;
    if(!entry)return;
    const type=entry.kind==="point"?"pins":entry.kind==="river"?"rivers":
      entry.featureKind==="lake"?"lakes":"areas";
    mapAdapter.setTemporaryPlateLabelsVisible(state.labelsVisible!==false&&state.labelTypes?.[type]!==false);
  }
  function clearSearchObject(){
    duplicateDialog.close();
    cancelGeometrySearch();
    geographicSearch.cancel();
    gpsLocation?.close();
    if(!temporarySearchEntry)return;
    const wasRiver=temporarySearchEntry.kind==="river";
    temporarySearchEntry=null;
    platePanel?.close();
    mapAdapter?.clearTemporaryPlateArea();
    if(wasRiver)routeMapView?.resumeFit();
  }
  function clearObjectPreview(){
    temporaryMove.cancel();
    clearSearchObject();
    temporaryLayerPicker?.close();
    platePanel?.close();
    gpsLocation?.close();
    mapAdapter?.clearTemporaryPlateArea?.();
    if(temporaryInfoPin){temporaryInfoPin=null;renderMarkers();}
  }
  function createAreaObject(source,kind,nameOverride=null,layerId=PRIVATE_ID){
    const area=objectCreation.createArea(state,source,kind,layerId,nameOverride);
    flashNewObject(kind==="lake"?"lakes":"areas",area.id);
    save();renderLayers();renderGeometry();
    return area;
  }
  const objectSearchController=new window.Pin2MapObjectSearchController({
    document,getElement:$,searchDomain:objectSearch,
    getProject:()=>state,getSpotlight:()=>notesMapView?null:objectSearchSpotlight,
    getMenu:()=>null,
    render:()=>{
      const view=objectSearchController.view;
      if(notesMapView?.type==="pin")notesSpotlight?.setActive(!(view?.guided&&view.onlyHits));
      renderMarkers();
      renderGeometry();
    },
    onFit:selected=>{
      liveGps?.pause();
      return fitVisibleProject.fit({project:selected,pinFilter,padding:[60,80],
        mapPort:mapAdapter,onFit:updatePanelLayout});
    },
    cancelPlace:()=>searchForm.cancel(),
    cancelGeometry:()=>cancelGeometrySearch(),
    hidePlaceResults:()=>searchView.hide(),
    updateClear:()=>searchForm.updateClear()
  });
  function chooseSearchMoveTarget(){
    const view=objectSearchController.view;
    if(!view?.matches.length)return;
    layerView.chooseMoveTarget(view.matches.length,(id,draft)=>{
      if(objectSearchController.view!==view||!view.matches.length)return false;
      const layer=draft?layerCreation.createConfigured(draft.name,draft.color,draft.index):layerById(id);
      if(!layer)return false;
      const moved=layerOps.moveMatches(state,view.matches,layer.id);
      if(!moved)return false;
      searchTypeMenu.end(true);
      save();renderLayers();renderPinPanel();
      showNotice(moved+" Objekte verschoben");
      return true;
    });
  }
  const resetObjectSearch=()=>objectSearchController.reset();
  const refreshObjectSearch=()=>objectSearchController.refresh();
  const fitObjectSearchMatches=matches=>objectSearchController.fit(matches);
  function clearImportSpotlight(){
    clearTimeout(importSpotlightTimer);
    importedPinIds.clear();
    importSpotlight?.setActive(false);
  }
  const endObjectSearch=()=>objectSearchController.end();
  function runSearchMode(mode,options){
    clearObjectPreview();
    resetObjectSearch();
    if(mode==="objects"){searchTypeMenu.show();return;}
    if(mode==="gps"){gpsLocation?.locate();return;}
    if(mode==="pin"){searchForm.submit();return;}
    void geometrySearch.findGeometry(mode,$("searchInput").value,{confirmRiver:mode==="river"});
  }
  const searchMessage = msg => searchView.message(msg);
  const choosePlace = result => searchPinTransfer.choose(result);
  const renderResults = (list,query,options) => searchPinTransfer.present(list,query,{
    ...options,actions:[...(options?.actions||[]),{
      label:"Nach Fluss suchen?",river:true,run:()=>{
        if($("searchInput").value.trim()===query)runSearchMode("river");
      }
    }]
  });
  const geographicSearch=window.Pin2MapGeographicSearch({
    places:placeSearch,lookupPlate:query=>plateSearch.find(query),
    getCenter:()=>mapAdapter.getViewport().center,
    getCountry:()=>{
      const point=geometrySearch.getAreaHierarchyPoint();
      if(!point)return "";
      const center=mapAdapter.project(mapAdapter.getViewport().center);
      const reference=mapAdapter.project(point);
      return Math.hypot(center.x-reference.x,center.y-reference.y)<=2
        ?String(geometrySearch.getAreaHierarchyCountry()||"").toLowerCase():"";
    }
  });

  const searchForm = new window.Pin2MapSearchFormController({
    getElement:$,
    search:(query,hooks)=>{
      clearObjectPreview();cancelGeometrySearch();
      return geographicSearch.search(query,{state,allowed:state.allowGeocode,...hooks,onCacheWrite:save});
    },
    onResults:renderResults,
    onMessage:searchMessage,
    onInputChange:()=>{
      searchView.hide();cancelGeometrySearch();

    },
    cancelSearch:()=>geographicSearch.cancel()
  });
  const mapInteraction=new window.Pin2MapMapInteractionController({
    getElement:$,
    onMoveBegin:()=>moveController.begin(),
    isTemporaryMoveActive:()=>temporaryMove.isActive(),
    onTemporaryMoveCancel:()=>temporaryMove.cancel(),
    onRegularMoveCancel:()=>moveController.cancel(),
    onTemporaryMoveConfirm:()=>temporaryMove.confirm(),
    onRegularMoveConfirm:()=>moveController.confirm(),
    onMapClick:handler=>mapAdapter.onMapClick(handler,{
      allowNonSurface:()=>uiState.moveMode||temporaryMove.isActive()||satelliteInspector.isActive()
    }),
    isSatellitePicking:()=>satelliteInspector.isActive(),
    onSatellitePick:position=>satelliteInspector.pick(position),
    onRegularMapClick:position=>mapClickCoordinator.handle(position),
    attachLongPress:()=>gestures.attachLongPress()
  });
  const nameLabelMenu=new window.Pin2MapNameLabelMenu({
    getElement:$,document,getVisible:()=>state.labelsVisible,getTypes:()=>state.labelTypes,
    onOpening:()=>{basemapMenu.close();pinInfoMenu.close();uiShell.closePanels();searchView.hide();},
    onChange:(visible,types)=>{
      state.labelsVisible=visible;
      state.labelTypes=types;
      refreshTemporaryLabels();
      save();renderMarkers();renderGeometry();updateLabelButton();
      if(routeMapView?.snapshot?.mode==="transit")routeMapView.render(routeMapView.snapshot);
    }
  });
  const updateLabelButton = () => {
    uiShell.updateLabelButton(state.labelsVisible);
    nameLabelMenu.render();
  };
  const mapViewControls=new window.Pin2MapMapViewControls({
    getElement:$,document,
    getLayers:()=>state.layers,
    onLabelCycle:()=>nameLabelMenu.cycle(),
    labelMenus:{labelsToggle:()=>nameLabelMenu.open(),pinInfoButton:()=>pinInfoMenu.open()},
    onObjectMode:mode=>{
      if(mapObjectMode!=="all"&&mapObjectMode!==mode)revealedObjects.clear();
      mapObjectMode=mode;
      renderMarkers();renderGeometry();
    },
    getLabelsVisible:()=>state.labelsVisible,
    setLabelsVisible:visible=>{state.labelsVisible=visible;},
    onSave:()=>save(),
    onRenderMarkers:()=>renderMarkers(),
    onUpdateLabelButton:()=>updateLabelButton(),
    layerView,overlayCoordinator,
    onToggleSettings:()=>overlayCoordinator.togglePanel("settingsPanel"),
    readLocalPreference:key=>appStorage.readPreference(key),
    writeLocalPreference:(key,value)=>appStorage.writePreference(key,value)
  });

  const appLifecycle=new window.Pin2MapAppLifecycleController({
    windowTarget:window,documentTarget:document,getElement:$,
    onRefresh:()=>window.Pin2MapPwaRefresh.refresh({
      button:$("refreshButton"),save:dbWrite,showNotice
    }),
    onHidden:()=>{flushHistoryRecord();persistence.flushOnHidden();},
    hasUnsavedProject:()=>persistence.hasPendingProject,
    onRetryStorage:()=>persistence.writePending().catch(()=>{}),
    onBackupStorage:()=>transferController.exportRecovery()
  });
  function bind() {
    transferController.bind();
    searchForm.bind();
    const keepObjects=$("guidedKeepObjects");
    searchTypeMenu=new window.Pin2MapGuidedSearch({
      doc:document,input:$("searchInput"),form:$("searchForm"),panel:$("searchTypeMenu"),app:$("app"),
      icons:window.Pin2MapIcons,clearButton:$("searchClear"),keepObjects,
      includeHidden:appStorage.readPreference("guidedAllLayers")!=="false",
      initiallyKeepObjects:appStorage.readPreference("guidedKeepObjects")!=="false",
      onKeepObjects:value=>{
        appStorage.writePreference("guidedKeepObjects",value);
        objectSearchController.setOnlyHits(!value);
      },
      persistScope:value=>appStorage.writePreference("guidedAllLayers",value),
      beforeOpen:input=>{overlayCoordinator.closeMapMenus({preserveFocus:input});searchForm.cancel();},
      getProject:()=>state,search:objectSearch.guidedGroups,
      distance:(hit,center)=>fitVisibleProject.distance(hit,center),
      canRiver:query=>{
        const kind=geographicSearch.classify(query);
        return state.allowGeocode&&!kind.coordinate&&!kind.postal&&!kind.numeric&&/\p{L}/u.test(query);
      },
      cancelPending:()=>{searchForm.cancel();cancelGeometrySearch();searchView.hide();},
      external:runSearchMode,externalOpen:()=>searchView.isVisible(),
      capture:()=>({
        viewport:mapAdapter.getViewport(),persistableViewport:mapAdapter.getPersistableViewport(),
        gpsMode:liveGps?.mode
      }),
      onMoveMatches:chooseSearchMoveTarget,
      onPreview:(matches,refresh)=>{
        clearImportSpotlight();
        closeAllMapMenus();
        clearObjectPreview();
        objectSearchController.present(matches,{onlyHits:!keepObjects.checked,refresh});
      },
      finish:(origin,keep)=>{
        resetObjectSearch();
        if(keep){persistViewport();flushHistoryRecord();return;}
        if(!origin)return;
        if(origin.gpsMode==="follow"&&liveGps?.mode==="free"){
          mapAdapter.setView(origin.persistableViewport,{animate:false});
          liveGps.toggle();
        }else if(liveGps?.mode!=="follow")mapAdapter.setView(origin.viewport,{animate:false});
      }
    });
    searchTypeMenu.bind();
    pinTagField=makeObjectTagField("pinTagField",$("pinPanel"),selectedPin);
    $("pinCommandRow").append(pinTagField);
    pinInfoMenu.bind();
    // Launcher capture and same-button toggle semantics live in the UI owner.
    overlayCoordinator.bindMapLaunchers();
    mapViewControls.bindMapButtons();
    appLifecycle.bindRefresh();
    overlayCoordinator.bind();
    basemapMenu.bind();
    nameLabelMenu.bind();
    satelliteInspector.bind();
    mapViewControls.bindSettingsAndLayerActions();
    const colorSettings=new window.Pin2MapColorSettingsView({
      document,getElement:$,palette,
      getProject:()=>state,onChange:()=>{
        save();renderLayers();renderMarkers();renderGeometry();renderPinPanel();
        routePanel?.transitPanel.renderColors();
      }
    });
    colorSettings.bind();
    const tagSettings=new window.Pin2MapProjectTagSettings({
      document,getElement:$,getProject:()=>state,read:query=>projectTags.list(state,query),
      icons:window.Pin2MapIcons,onShow:id=>searchTypeMenu.showTag(id),
      hasName:(name,omitId)=>projectTags.hasName(state,name,omitId),
      mutate:(action,value,target)=>{
        let result;
        if(action==="create")result=projectTags.create(state,uid(),value);
        else if(action==="restore")result=projectTags.create(state,value.id,value.name);
        else if(action==="rename")projectTags.rename(state,value,target);
        else projectTags.remove(state,value,{targetId:target});
        const known=new Set((state.tags||[]).map(tag=>tag.id));
        searchTypeMenu.ids=searchTypeMenu.ids.filter(id=>known.has(id));
        searchTypeMenu.render(searchTypeMenu.body.scrollTop);
        renderPinPanel();geometryEditor?.renderTags();
        save();return result;
      },onError:showNotice
    });
    tagSettings.bind();
    const settingsTabs=new window.Pin2MapSettingsTabsController({
      getElement:$,
      renderColors:()=>colorSettings.render(),renderTags:()=>tagSettings.render(),
      getProject:()=>state,hasProjectBackup:()=>projectStore?.hasFileBackup(),
      deleteProject:()=>fileSession.deleteLocal(),restoreProject:()=>fileSession.restoreBackup(),
      setProjectName:value=>{state.projectName=projectModel.normalizeProjectName(value);save();return state.projectName;},
      versionOf:(controller,MessageChannel,timeout)=>window.Pin2MapPwaRefresh.versionOf(controller,MessageChannel,timeout),
      parseVersion:code=>window.Pin2MapPwaRefresh.parseVersion(code),
      getWorkerController:()=>navigator.serviceWorker?.controller,
      getMessageChannel:()=>window.MessageChannel,
      fetchWorker:(url,options)=>fetch(url,options),
      document,inspectStorage:()=>appStorage.inspect(),
      resetStorage:()=>appStorage.reset(),
      confirmReset:message=>window.confirm(message),reload:()=>location.reload(),
      getObsidian:readObsidian,setObsidian:(field,value)=>{
        try{appStorage.writePreference(obsidianPreferences[field],value);}
        catch{showNotice("Obsidian-Einstellung konnte nicht gespeichert werden.");}
      }
    });
    settingsTabs.bind();

    pinEditorActions.bind();
    pinDetails.bind();
    pinDetails.onNoteOwner=()=>noteEditor.gallery?.refresh();
    routePanel?.bind();
    pinNavigation.bind();
    noteEditor.bind();
    window.Pin2MapObjectDialogCore.bindNoteLaunch({
      textarea:$("pinNotes"),editor:noteEditor,
      getName:()=>selectedPin()?.name||"",
      getNote:()=>selectedPin()?.note||"",
      getNoteLinks:()=>selectedPin()?.noteLinks,
      getObject:selectedPin,
      saveImages:noteImages=>{
        const pin=selectedPin();
        if(pin){window.Pin2MapNoteLinks.updateNote(pin,{noteImages});save();renderMarkers();}
      },
      matchMedia:query=>window.matchMedia(query)
    });
    mapInteraction.bindPinMoveButtons();
    pinDeleteDialog.bind();

    mapInteraction.bindMapClick();
    mapInteraction.bindLongPress();
    mapOverlayLayout.bind();
    appLifecycle.bindVisibility();
  }
  function bindLiveTrack(){
    const option=$("settingsLiveGpsTrack"),preference="pin2map-live-gps-track";
    try{option.checked=appStorage.readPreference(preference)==="true";}catch{}
    const active=()=>option.checked&&liveGps?.visible&&liveGps.mode!=="off";
    const current=()=>liveGps?.position&&Date.now()-liveGps.positionTime<=15000?liveGps.position:null;
    const render=()=>mapAdapter.showLiveTrack(liveTrack.snapshot(),(_,point)=>{
      if(geometryEditor?.draft)return;
      closeAllMapMenus();
      mapAdapter.showLiveTrackActions(point,{document,icons:window.Pin2MapIcons,
        onSave:()=>edit(point),onRemove:()=>{
          liveTrack.reset();
          if(active()&&current())liveTrack.fix(current(),Date.now());
        }
      });
    });
    const edit=point=>{
      const snapshot=liveTrack.snapshot();
      if(!snapshot.chains.length)return;
      const date=new Date(snapshot.startedAt);
      const name="Track "+date.toLocaleDateString("de-DE",{day:"2-digit",month:"2-digit",year:"numeric"})+
        " – "+date.toLocaleTimeString("de-DE",{hour:"2-digit",minute:"2-digit"});
      const kilometers=window.Pin2MapTrackGeometry.length(snapshot)/1000;
      const duration=snapshot.session.sections.reduce((sum,section)=>sum+section.at(-1).time-section[0].time,0);
      const minutes=Math.floor(duration/60000);
      const note=[date.toLocaleDateString("de-DE"),kilometers.toLocaleString("de-DE",{maximumFractionDigits:2})+" km",
        minutes?Math.floor(minutes/60)+" h "+minutes%60+" min":""].filter(Boolean).join(" · ");
      const draft={...snapshot,id:uid(),name,layerId:PRIVATE_ID,note,color:"#1764BF",
        createdAt:date.toISOString()};
      const {x,y}=mapAdapter.project(point),rect=mapAdapter.getContainer().getBoundingClientRect();
      geometryEditor.show("river",draft,state.layers,{x:x+rect.left,y:y+rect.top},{showFit:false,
        draft:{commit:async model=>{
          let item;
          try{
            item=projectFeatures.createTrack(state,model,model.layerId);
            await dbWrite();
          }catch{
            if(item)projectFeatures.remove(state,"river",item.id);
            showNotice("Track konnte nicht gespeichert werden");
            return false;
          }
          liveTrack.consume(snapshot,active(),current(),Date.now());
          renderLayers();renderGeometry();
          return true;
        }}
      });
    };
    liveTrack=new window.Pin2MapLiveGpsTrack.LiveGpsTrack(()=>{if(liveTrack)render();});
    window.Pin2MapLiveGpsTrack.bindOption(option,checked=>{
      try{appStorage.writePreference(preference,String(checked));}catch{}
      liveTrack.breakSection();
      if(active()&&current())liveTrack.fix(current(),Date.now());
    });
  }
  async function init() {
    if(!window.L){$("notice").textContent="Die Kartenbibliothek konnte nicht geladen werden. Bitte Internetverbindung prüfen."; $("notice").classList.remove("hidden");return;}
    let savedProject;
    try {projectStore=await window.Pin2MapIndexedDBProjectStore.open();savedProject=await projectStore.loadProject({trackRevision:true});}
    catch(e){
      projectStore?.close();projectStore=null;
      appLifecycle.showStorageWarning("Der lokale Projektspeicher konnte nicht geladen werden. Neue Änderungen sind nur in diesem Tab verfügbar.",false);
    }
    state=window.Pin2MapProjectHydration.hydrate(savedProject,{
      defaults,privateLayerId:PRIVATE_ID,cleanupSearch:project=>placeSearch.cleanup(project)
    });
    if(!Array.isArray(state.favorites))state.favorites=[];
    // Preserve personalized Privat colors; migrate only legacy default gray.
    window.Pin2MapLayerPalette.repairPrivate(state);
    projectFeatures.ensure(state);
    let fileProjectId=state.fileSync?.projectId;
    if(!fileProjectId&&projectStore){
      try{fileProjectId=await projectStore.ensureFileIdentity(uid);}
      catch(error){console.warn("Projekt-ID konnte nicht gespeichert werden",error);}
    }
    state=fileTracking.initialize(state,{legacy:Boolean(savedProject),projectId:fileProjectId});
    mapAdapter=window.Pin2MapLeafletAdapter.mount("map",{center:{lat:state.viewport.lat,lng:state.viewport.lng},zoom:state.viewport.zoom});
    const routingCore=new window.Pin2MapRouting.RoutingService();
    routingCore.register("car",new window.Pin2MapCarRouting.CarRoutingProvider({fetchImpl:window.fetch.bind(window)}));
    routingCore.register("bicycle",new window.Pin2MapBicycleRouting.BicycleRoutingProvider({fetchImpl:window.fetch.bind(window)}));
    routingCore.register("pedestrian",new window.Pin2MapBicycleRouting.PedestrianRoutingProvider({fetchImpl:window.fetch.bind(window)}));
    const transitProvider=new window.Pin2MapTransitRoutingProvider({fetchImpl:window.fetch.bind(window)});
    routingCore.register("transit",transitProvider);
    const transitSearch=new window.Pin2MapTransitRouteSearch({
      calculate:request=>routingCore.calculate({mode:"transit",...request}),
      completeGeometry:(routes,signal,available)=>transitProvider.completeGeometry(routes,signal,available),
      stopNear:(flag,signal)=>transitProvider.stopNear(flag,signal)
    });
    const activePlan=new window.Pin2MapActiveCarRoute.ActiveCarRoute();
    const routePinById=id=>pinOps.findPin(state,id);
    const guideKey=()=>routeSession?.guideKey()||"car:fast:0:standard:0";
    const guidesFor=key=>state.routeGuideOptions?.[key]||
      (key==="car:fast:0:standard:0"?state.routeGuides:[]);
    routeGuideSession=new window.Pin2MapRouteGuideSession.RouteGuideSession({
      getGuides:()=>guidesFor(guideKey()),
      setGuides:guides=>{
        state.routeGuideOptions[guideKey()]=guides;
        save();
      },
      makeId:uid,onChange:change=>{
        renderRouteGuides();
        if(routeSession?.plan.ready())void routeSession.guidesChanged(change);
      }
    });
    routeMapView=new window.Pin2MapCarRouteMapView.CarRouteMapView({
      mapPort:mapAdapter,
      scheduleFrame:callback=>requestAnimationFrame(callback),
      // The pilot owns the viewport, including its free and overview modes.
      // Check at frame execution: a panel layout may already have queued a fit.
      canAutoFit:()=>!mapAdapter.navigationOrigin&&!transitPanel.following&&!selectedPin()&&temporarySearchEntry?.kind!=="river",
      getLayout:()=>({
        map:$("map").getBoundingClientRect(),
        obstacles:[...document.querySelectorAll(".topbar,#app > button,#routePanelToggle,#carRoutePanel,#map .leaflet-control")]
          .filter(element=>element.getClientRects().length&&getComputedStyle(element).visibility==="visible")
          .map(element=>element.getBoundingClientRect())
      }),
      showTransitLabels:()=>state.labelsVisible!==false&&state.labelTypes?.transit!==false,
      onLineClick:index=>routePanel?.focusLeg(index),
      confirmRemove:message=>window.confirm(message),
      onGuideRemoveRequest:id=>routeGuideSession.remove(id)
    });
    const readRouteTimeFactors=()=>{
      try{return JSON.parse(appStorage.readTimeFactors())||{};}catch{return {};}
    };
    const transitPanel=new window.Pin2MapTransitRoutePanel({
      document,getElement:$,icons:window.Pin2MapIcons,getPin:routePinById,
      onQuery:query=>routeSession.setTransitQuery(query),onSearch:()=>routeSession.startTransitSearch(),
      onSelect:index=>routeSession.selectVariant(index),
      onHide:()=>routePanel.setVisible(false),
      isMapInteraction:target=>$("map").contains(target)||target.closest?.("#liveGpsButton,#mapActionChooser"),
      onGuideFocus:(status,fit,mode)=>routeMapView.guide(status,fit,mode),
      onGuideMap:mode=>{
        liveGps?.overview(Boolean(mode?.all));
        if(mode)routeMapView.fit(mode.all?null:mode.index);
      },
      onGuideEnd:()=>$("routeEnd").click(),
      onGuideDecision:accept=>routeSession.decideGuidance(accept),
      onLegSelect:(index,options)=>{routeMapView.pauseGuidance();routePanel.selectLeg(index,options);routeMapView.fit(index);routeMapView.flash(index);},
      onContinue:(index,options)=>routeSession.continueTransit(index,options),
      onCompare:mode=>routeSession.compareTransit(mode),
      getSignals:()=>palette.colors(state).signals,
      open:url=>window.open(url,"_blank","noopener,noreferrer"),colors:window.Pin2MapCarRouteMapView.COLORS
    });
    const clearRouteGuides=()=>{state.routeGuides=[];state.routeGuideOptions={};};
    routePanel=new window.Pin2MapCarRoutePanel.CarRoutePanel({
      transitPanel,
      onNavigate:()=>navigationPreparation?.open(()=>routeSession.navigationSnapshot()),
      isMapSurface:target=>$("map").contains(target)||target.closest?.("#liveGpsButton,#mapActionChooser"),
      document,getElement:$,icons:window.Pin2MapIcons,getPin:routePinById,
      onLegSelect:index=>{routeMapView.fit(index);routeMapView.flash(index);},
      onMode:mode=>routeSession.setMode(mode,{departNow:mode==="transit"}),
      onActiveProfile:profile=>routeSession.setActiveProfile(profile),
      onVariantSelect:index=>routeSession.selectVariant(index),
      variantColors:window.Pin2MapCarRouteMapView.VARIANT_COLORS,
      pinRoleColors:window.Pin2MapPinMarkerView.ROUTE_COLORS,
      onAssignLayer:anchor=>{
        const route=routeSession.snapshot();
        if(route.loading||!route.legs.some(leg=>leg.geometry)){
          showNotice("Bitte zuerst eine Route mit Kartenverlauf berechnen.");return;
        }
        temporaryLayerPicker.show({kind:"routeGpx",route},state.layers,anchor);
      },
      onEnd:choice=>{
        const pinId=routeSession.snapshot().quickStartId;
        clearRouteGuides();
        routeSession.clear();save();renderPinPanel();
        if(choice==="pin"&&pinId)deleteProjectPin(pinId);
      },
      confirmEnd:snapshot=>{
        mapAdapter.cancelPan();
        return snapshot?.quickStartId?quickRouteDialog.confirmEnd():
          window.confirm("Routing wirklich beenden?");
      },
      onReverse:()=>{routeSession.reverse();renderPinPanel();},
      onOrder:order=>routeSession.setOrder(order),
      onTimeProfile:profile=>routeSession.setTimeProfile(profile),
      readTimeFactors:readRouteTimeFactors,
      writeTimeFactors:factors=>{
        routeSession.setTimeFactors(factors);
        try{appStorage.writeTimeFactors(JSON.stringify(factors));}catch{}
      },
      onAll:()=>{
        const pins=objectPresentation.routingCandidates.filter(pin=>mapAdapter.containsPoint(pin));
        const result=routeSession.toggleVisible(pins.map(pin=>pin.id));
        showNotice(result.active?result.count+" sichtbare Pins als Zwischenziele übernommen.":
          "Direkte Route ohne Zwischenziele.");
      },
      onOptions:opts=>{try{routeSession.options(opts);}catch(e){showNotice(String(e.message));}},
      onToggle:()=>{
        const current=routeSession.snapshot();
        try{routeSession.options({avoidTolls:!current.avoidTolls});}
        catch(e){showNotice(String(e.message));}
      },
      onApple:()=>{
        const route=routeSession.snapshot();
        const start=routePinById(route.startId),target=routePinById(route.targetId);
        if(!start||!target)return;
        if(route.waypointIds.length)showNotice("Apple Karten übernimmt hier nur Start und Ziel, keine Zwischenziele.");
        window.open(window.Pin2MapAppleMapsLinks.routeUrl(start,target),"_blank","noopener,noreferrer");
      },
      onOpen:()=>{
        closeAllMapMenus();
        for(const dialog of document.querySelectorAll("dialog[open]")){
          if(dialog.dispatchEvent(new Event("cancel",{cancelable:true})))dialog.close("cancel");
        }
      },
      onLayoutChange:()=>routeMapView.scheduleFit(),onShowNotice:showNotice
    });
    routeSession=new window.Pin2MapCarRouteSession.CarRouteSession({
      transitSearch,plan:activePlan,getPin:routePinById,getGuides:guidesFor,
      onGuideWarning:count=>showNotice(count===1?"Eine Richtungsflagge konnte nicht sinnvoll berücksichtigt werden.":
        count+" Richtungsflaggen konnten nicht sinnvoll berücksichtigt werden."),
      calculate:request=>routingCore.calculate(request),
      onChange:snapshot=>{
        routeMapView.render(snapshot);renderRouteGuides();renderMarkers();routePanel.render(snapshot);
        routePanel.syncPinButtons(selectedPin());
        if(!restoringProjectRoute){
          const active=(routeSession.plan.startId||routeSession.plan.targetId)?routeSession.exportSet({includeViews:false}):null;
          if(!window.Pin2MapProjectChangeJournal.equal(state.activeRouting??null,active)){
            state.activeRouting=active;
            persistence.save();
          }
        }
      },
      onError:showNotice,timeFactors:readRouteTimeFactors()
    });
    renderRouteGuides=()=>routeMapView?.guides(routeGuideSession.list());
    renderRouteGuides();
    geometryEditor=new window.Pin2MapGeometryEditor({
      document,icons:window.Pin2MapIcons,onUpdate:saveGeometry,
      onNavigate:window.Pin2MapNavigationPreparation?(item,close)=>navigationPreparation?.open(()=>item,close):undefined,
      onTrackReverse:item=>{
        window.Pin2MapTrackGeometry.reverse(item);save();renderGeometry();
        void dbWrite().catch(()=>showNotice("Track konnte nicht gespeichert werden"));
      },
      onTrackDownload:item=>transferController.download(
        projectTransfer.encodeGpx({...state,pins:[],rivers:[item]}),"gpx","application/gpx+xml;charset=utf-8",item.name),
      makeTagField:(panel,getObject,getType)=>makeObjectTagField("geometryTagField",panel,getObject,getType),
      renderTagSummary:(field,ids)=>tagPicker.summary(field,ids),
      onDelete:deleteGeometry,onFitArea:item=>mapAdapter.fitGeometry(item,{maxZoom:null}),
      onWikipedia:name=>{
        const url="https://de.wikipedia.org/w/index.php?search="+encodeURIComponent(name);
        const a=document.createElement("a");a.href=url;a.target="_blank";a.rel="noopener noreferrer";
        document.body.append(a);a.click();a.remove();
      }
    });
    const isPreciseGuide=()=>routeSession.mode!=="transit"&&mapAdapter.getViewport().zoom>=16;
    mapActionChooser=new window.Pin2MapMapActionChooser({
      onQuickRoute:point=>void quickMapRoute.run(point),
      document,getElement:$,icons:window.Pin2MapIcons,
      onPin:point=>previewPin(point.lat,point.lng,"","map"),
      onArea:point=>void findAreaAt(point),
      getPrivateColor:()=>layerById(PRIVATE_ID).color,
      isPreciseGuide,
      onGuide:point=>{
        if(routeSession.mode==="transit"&&routeGuideSession.list().length>=2){
          showNotice("Für ÖPNV sind bis zu zwei Richtungsflaggen möglich.");return;
        }
        routeGuideSession.add({...point,radiusMeters:mapAdapter.metersForPixels(point,40),
          precise:isPreciseGuide()});
        showNotice("Richtungsflagge gesetzt.");
      }
    });
    mapActionChooser.bind();
    mapAdapter.on("zoom",()=>mapActionChooser.updateGuide());
    gpsLocation=new window.Pin2MapGpsLocationController({
      document,getElement:$,geolocation:navigator.geolocation,
      mapPort:{
        getViewport:()=>mapAdapter.getViewport(),
        setView:(view,options)=>{liveGps?.pause();mapAdapter.setView(view,options);}
      },onNotice:showNotice,
      onAccept:(point,name)=>addPin(point.lat,point.lng,name,"gps"),
      onPreview:(point,name)=>showTemporaryObject({kind:"point",point,name,label:name,source:"gps",preserveViewport:true})
    });
    gpsLocation.bind();
    bindLiveTrack();
    liveGps=window.Pin2MapLiveGps.bind({document,button:$("liveGpsButton"),icons:window.Pin2MapIcons,
      map:mapAdapter,geolocation:navigator.geolocation,wakeLock:navigator.wakeLock,onError:showNotice,
      onTrackMode:(mode,previous)=>{
        if(mode==="off")liveTrack.breakSection();
        if(previous==="off"&&mode==="follow"&&!liveGps?.beforeNavigation){
          mapAdapter.closeLiveTrackActions();
          liveTrack.reset();
        }
      },
      onTrackFix:(point,time)=>{
        if($("settingsLiveGpsTrack").checked)liveTrack.fix(point,time);
      },
      onNavigationFix:fix=>navigationPilot?.session.position(fix),
      onTrackBreak:()=>liveTrack.breakSection()});
    quickRouteDialog=new window.Pin2MapQuickMapRouteDialog({document,getElement:$,
      searchPins:window.Pin2MapObjectSearch.matchNavigationPins
    });
    const quickMapRoute=new window.Pin2MapQuickMapRoute({
      chooseTarget:(pins,position,options)=>quickRouteDialog.choose(pins,position,options),
      locate:()=>gpsLocation.currentPosition(),listPins:()=>state.pins,
      createMapPin:point=>addPin(point.lat,point.lng,"","map"),
      createGpsPin:point=>gpsLocation.save(point),
      startFast:(start,target)=>{
        clearRouteGuides();save();routePanel.setVisible(true);
        return routeSession.startFast(start,target);
      },
      onError:error=>showNotice("Routing konnte nicht gestartet werden: "+error.message)
    });
    // Selecting a layer is the ONLY commit action. Merely pressing the
    // green preview check opens the isolated layer menu without saving.
    temporaryLayerPicker=new window.Pin2MapTemporaryLayerPicker({
      document,icons:window.Pin2MapIcons,
      getLayers:()=>state.layers,
      onCreate:()=>layerCreation.create(),
      onChoose:(entry,layerId)=>{
        const layer=layerById(layerId);
        if(!layer)return;
        if(entry.kind==="routeGpx"){
          const track=window.Pin2MapGpxAttachmentExport.prepareLine(entry.route,state.rivers,layerId);
          if(!track){showNotice("Für diese Route ist kein GPX-Pfad verfügbar.");return;}
          projectFeatures.createTrack(state,{...track,id:uid()},layerId);
          save();renderLayers();renderGeometry();
          showNotice("GPX-Pfad in „"+layer.name+"“ gespeichert");
          void dbWrite().catch(()=>showNotice("GPX-Pfad konnte nicht gespeichert werden"));
          return;
        }
        // The preview remains untouched unless a real layer was selected.
        clearObjectPreview();
        // Quick save never leaves a previously selected editor open.
        uiState.clearSelection();
        geometryEditor?.close(false);
        renderPinPanel();
        if(entry.kind==="point"){
          const name=entry.referencePlace?
            entry.label+" – "+entry.referencePlace+" (Ersatzort)":entry.name||entry.label;
          const pin=pinOps.createPin(state,{
            id:uid(),lat:entry.point.lat,lng:entry.point.lng,name,layerId
          },{validatePosition:projectModel.position,cleanText});
          if(entry.source==="gps")pendingNewGpsPinId=pin.id;
          save();renderLayers();renderMarkers();
        }else if(entry.kind==="river"){
          projectFeatures.createRiver(state,{
            id:uid(),name:entry.label,chains:entry.chains,createdAt:new Date().toISOString()
          },layerId);
          save();renderLayers();renderGeometry();
        }else createAreaObject({name:entry.label,geojson:entry.geojson},
          entry.featureKind||"area",null,layerId);
        if(!layer.visible)showNotice("Objekt in ausgeblendeter Ebene „"+layer.name+"“ gespeichert");
        void dbWrite().catch(()=>showNotice("Objekt konnte nicht gespeichert werden"));
      }
    });
    temporaryLayerPicker.bind();
    platePanel=new window.Pin2MapLicensePlatePanel({
      document,getElement:$,icons:window.Pin2MapIcons,mapPort:mapAdapter,
      getLayers:()=>state.layers,privateId:PRIVATE_ID,
      getLayerOrder:()=>readTemporaryLayerOrder(),
      onVisibility:(id,visible)=>{
        revealedObjects.clear();
        filterOps.setLayerVisible(state,id,visible);
        save();renderLayers();renderMarkers();renderGeometry();
      },
      onQuickRoute:point=>void quickMapRoute.run(point,{gpsStart:true}),
      onAccept:(entry,layerId)=>void acceptTemporaryObject(entry,layerId)
    });
    platePanel.bind();
    gestures=window.Pin2MapMapGestureController({
      mapAdapter,
      onSurfacePointerDown:dismissMapTap,
      getBasemap:()=>state.basemap,
      isMoveMode:()=>uiState.moveMode||temporaryMove.isActive(),
      isInspectMode:()=>satelliteInspector.isActive(),
      selectPin:handleMarkerTap,addPin,renderMarkers,persistViewport,updatePanelLayout,
      scheduleFrame:requestAnimationFrame,
      vibrate:duration=>{if(navigator.vibrate)navigator.vibrate(duration);}
    });
    mapAdapter.setTemporaryPinGestureHandler((marker,onTap,zoomMarker)=>
      gestures.attachMarkerLongPress(marker,null,{
        onTap,transient:true,zoomMarker
      }),()=>gestures.isSuppressed());
    markerView=new window.Pin2MapPinMarkerView.PinMarkerView({
      mapAdapter,cleanText,defaultColor:COLORS[0],
      getRouteSnapshot:()=>routeSession?.snapshot(),
      getInfoLabel:pin=>pinInfoService.label(pin),
      formatInfo:info=>window.Pin2MapPinInfoLabel.labelMarkup(info,{
        getIconSvg:name=>window.Pin2MapIcons.svg(name,document).outerHTML
      }),
      onInfoClick:id=>{if(!gestures.suppressRetargetedMarkerClick())selectPin(id);},
      onLabelSelect:id=>{if(!uiState.moveMode&&!gestures.suppressRetargetedMarkerClick())selectPin(id);},
      onSelect:id=>{if(gestures.isSuppressed()||uiState.moveMode)return;handleMarkerTap(id);},
      attachGesture:(marker,id)=>gestures.attachMarkerLongPress(marker,id)
    })
    objectSearchSpotlight=new window.Pin2MapObjectSearchSpotlight.ObjectSearchSpotlight({
      document,mapPort:mapAdapter,
      getTargets:()=>[
        ...markerView.hitTargets(),...mapAdapter.getAreaLabelTargets(),
        ...mapAdapter.getRiverLabelTargets()
      ].filter(item=>objectSearchController.view?.ids.has(
        (item.type==="pin"?"pins":item.type==="river"?"rivers":
          item.kind==="lake"?"lakes":"areas")+":"+item.id))
    });
    importSpotlight=new window.Pin2MapObjectSearchSpotlight.ObjectSearchSpotlight({
      document,mapPort:mapAdapter,overlayClass:"p2m-import-spotlight",
      deferMotion:()=>importedPinIds.size>=100,
      getTargets:()=>markerView.hitTargets({ids:importedPinIds,includeLabels:false})
    });
    notesSpotlight=new window.Pin2MapObjectSearchSpotlight.ObjectSearchSpotlight({
      document,mapPort:mapAdapter,overlayClass:"p2m-notes-spotlight",
      getTargets:()=>notesMapView?.type==="pin"?
        markerView.hitTargets({ids:new Set([notesMapView.id]),includeLabels:false}):[]
    });
    featureOverlapZoom=new window.Pin2MapFeatureOverlapZoom.FeatureOverlapZoom({
      mapPort:mapAdapter,
      getTargets:()=>[...markerView.hitTargets(),...mapAdapter.getAreaLabelTargets()],
      getMaxZoom:()=>state.basemap==="topo"?17:19,
      onSelect:(type,id)=>{
        if(type==="pin"){selectPin(id);return;}
        const area=(state.areas||[]).find(item=>item.id===id);
        if(area){
          const marker=mapAdapter.getAreaLabelTargets().find(t=>t.id===id);
          if(marker)openGeometryEditor("area",area,marker.position);
        }
      },
      onBeforeZoom:()=>closeAllMapMenus(),
      onHistoryChange:()=>{persistViewport();setTimeout(flushHistoryRecord,0);},
      document,getElement:$
    });
    pinOverlapZoom=new window.Pin2MapPinOverlapZoom.PinOverlapZoom({
      mapPort:mapAdapter,preferDirectHit:/iPhone|iPod/.test(navigator.userAgent),
      getPins:()=>markerView.visiblePins(),
      getMaxZoom:()=>state.basemap==="topo"?17:19,
      onSelect:id=>selectPin(id),
      onBeforeZoom:()=>overlayCoordinator.closeAll(),
      onHistoryChange:()=>setTimeout(flushHistoryRecord,0),
      getElement:$,document
    });
    moveView=new window.Pin2MapPinMovePreview.PinMovePreview({
      mapAdapter,getElement:$,
      getAppRect:()=>$("app").getBoundingClientRect(),
      getViewport:()=>window.visualViewport||{offsetLeft:0,offsetTop:0,width:window.innerWidth,height:window.innerHeight},
      onPosition:position=>temporaryMove.isActive()?temporaryMove.previewAt(position):moveController.previewAt(position)
    });
    moveGuide=new window.Pin2MapPinMoveGuide({
      mapAdapter,requestFrame:callback=>window.requestAnimationFrame(callback),
      cancelFrame:id=>window.cancelAnimationFrame(id)
    });
    panelPositioner=new window.Pin2MapPinPanelPositioner.PinPanelPositioner({
      mapAdapter,getElement:$,document,getPinAnchors:id=>markerView.dialogAnchors(id)
    });
    moveController=new window.Pin2MapPinMoveController({
      uiState,getProject:()=>state,getSelectedPin:selectedPin,
      pinOperations:pinOps,validatePosition:projectModel.position,preview:moveView,
      onEnter:()=>{
        $("pinPanel").classList.add("hidden");
        document.body.classList.remove("pin-open");
        $("pinDialogTip").classList.add("hidden");
        $("moveBar").classList.add("hidden");
        moveGuide.start(selectedPin());
        markerView.setRelocationSource(uiState.selectedPinId);
        updateModeUI();
      },
      onExit:({committed}={})=>{
        moveGuide.stop();
        markerView.setRelocationSource(null);
        if(committed)uiState.clearSelection();
        updateModeUI();renderMarkers();renderPinPanel();
      },
      onCommitted:pin=>{
        save();renderMarkers();enrichPinAddress(pin);showNotice("Position gespeichert");
        routeSession.pinMoved(pin.id);
      }
    });
    await mapHistoryController.initialize();
    favoritesPanel=favoritesController.bind();
    mapAdapter.addScaleControl();
    for(const field of ["pinInfoDailyPeriod","pinInfoPrecipitationPeriod","pinInfoSunPeriod"]){
      // The old single period is retained when reopening an existing v122 project.
      if(!Object.hasOwn(savedProject||{},field)&&
        window.Pin2MapPinInfoService.PERIODS.includes(savedProject?.pinInfoPeriod))
        state[field]=savedProject.pinInfoPeriod;
    }
    syncPinInfoDisplay();
    // A previous worker may pair v544 (no library) or v547 (no grid)
    // HTML with current scripts. Keep the map and update button usable.
    const offlineDialog=$("offlineMapLibrary");
    if(offlineDialog&&window.Pin2MapOfflineMapManager){
      const selectionKey="pin2map-offline-map-selection-v1";
      offlineMaps=new window.Pin2MapOfflineMapLibraryController({
        dialog:offlineDialog,map:mapAdapter,gridButton:$("basemapOffline"),storage:appStorage,getStyle:()=>state.basemap,
        getSources:()=>window.Pin2MapOfflineMapPlan.sources(mapAdapter.getImageryQueryViewport(),routeSession?.snapshot(),state.rivers),
        launchers:["settingsOfflineMaps","transferOfflineImport","transferOfflineExport"].map($),
        onBeforeOpen:closeAllMapMenus,onDisplay:()=>setTileLayer(),onRestore:()=>setTileLayer(),onError:showNotice,
        onDownload:(blob,name)=>transferController.download(blob,"p2mmap","application/octet-stream",name),
        readSelection:()=>appStorage.readPreference(selectionKey),
        writeSelection:id=>{
          try{appStorage.writePreference(selectionKey,id);}
          catch{showNotice("Die Offline-Kartenauswahl konnte nicht gespeichert werden.");}
        }
      });
    }else{
      showNotice("Für Offline-Karten bitte „Neueste Version laden“ wählen.");
    }
    if(!await offlineMaps?.restore())setTileLayer();
    if(offlineMaps?.manager&&window.Pin2MapLoadNavigationPilot){
      try{await window.Pin2MapLoadNavigationPilot();}
      catch{showNotice("Für die Navigation bitte „Neueste Version laden“ wählen.");}
    }
    if(offlineMaps?.manager&&window.Pin2MapNavigationPilot){
      const runtime=new window.Pin2MapNavigationRuntime(document.querySelector('meta[name="pin2map-preview-version"]')?.content);
      const session=new window.Pin2MapNavigationSession({runtime,calculate:request=>routingCore.calculate(request),service:()=>offlineMaps.service()});
      navigationPilot=new window.Pin2MapNavigationPilot({session,library:offlineMaps,map:mapAdapter,
        gps:liveGps,notify:showNotice,closeMenus:closeAllMapMenus});
      if(window.Pin2MapNavigationPreparation){
        navigationPreparation=new window.Pin2MapNavigationPreparation({pilot:navigationPilot,storage:appStorage,
          selectMap:style=>basemapMenu.onSelect("openfreemap-"+style)});
      }
    }
    bind();
    if(state.activeRouting){
      routePanel.setVisible(false);
      restoreProjectRoute();
    }
    renderLayers();renderMarkers();renderGeometry();renderPinPanel();updateModeUI();updateLabelButton();
    const {externalPinReturn:previous,...remaining}=history.state||{};
    if(previous){
      history.replaceState(remaining,"");
      if(state.pins.some(pin=>pin.id===previous.id)){
        mapAdapter.setView(previous.viewport,{animate:false});
        selectPin(previous.id);
      }
    }
    // Observe only completed initialization: handlers, project and map views are ready.
    document.documentElement.dataset.pin2mapReady="true";
    void navigationPreparation?.restore();
    if("serviceWorker" in navigator && (location.protocol==="https:" || ["localhost","127.0.0.1"].includes(location.hostname)))navigator.serviceWorker.register("./sw.js",{updateViaCache:"none"}).catch(()=>{});
  }
  document.addEventListener("DOMContentLoaded",init);
})();
