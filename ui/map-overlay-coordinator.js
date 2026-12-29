"use strict";
/* Presentation-only map overlay coordination. Project state and map operations
 * are supplied as callbacks; no pin mutation, persistence or Leaflet here. */
(function(root){
  class MapOverlayCoordinator{
    constructor({getElement,document:doc,searchView,uiShell,basemapMenu,pinInfoMenu=null,getMoveMode,getSelectedPinId,onCancelMove,onClearSelection,getAdditionalMenuOpen=()=>false,closeAdditionalMenus=()=>{},onCancelGeometrySearch=()=>{},onResetPinSelection=()=>{},getFavoritesOpen=()=>false}){
      if(typeof getElement!=="function"||!doc||!searchView||!uiShell||!basemapMenu||
         [getMoveMode,getSelectedPinId,onCancelMove,onClearSelection].some(fn=>typeof fn!=="function"))
        throw new TypeError("Map overlay coordinator dependencies required");
      this.element=getElement;this.document=doc;
      this.searchView=searchView;this.uiShell=uiShell;this.basemapMenu=basemapMenu;
      this.pinInfoMenu=pinInfoMenu;
      this.getMoveMode=getMoveMode;this.getSelectedPinId=getSelectedPinId;
      this.onCancelMove=onCancelMove;this.onClearSelection=onClearSelection;
      if([getAdditionalMenuOpen,closeAdditionalMenus,onCancelGeometrySearch,onResetPinSelection].some(fn=>typeof fn!=="function"))
        throw new TypeError("Map menu coordination ports required");
      if(typeof getFavoritesOpen!=="function")throw new TypeError("Favorites open-state port required");
      Object.assign(this,{getAdditionalMenuOpen,closeAdditionalMenus,onCancelGeometrySearch,onResetPinSelection,getFavoritesOpen});
      this.listeners=[];
    }
    isAnyMapMenuOpen(){
      const ids=["pinPanel","geometryEditor","pinMobileNoteEditor","settingsPanel","layersPanel","transferPanel",
        "searchResults","searchTypeMenu","favoritesPanel","basemapMenu",
        "pinInfoMenu","nameLabelMenu","mapActionChooser","gpsPinPrompt","plateAreaConfirm","temporaryLayerPicker"];
      return ids.some(id=>{
        const element=this.element(id);
        return !!element&&!element.classList.contains("hidden");
      })||this.getAdditionalMenuOpen()||
        !!this.element("deleteDialog")?.open||this.getSelectedPinId()!==null;
    }
    closeMapMenus({preserveFocus}={}){
      // The order is a behavior contract: first dismiss transient tools and
      // pending geometry requests, then clear overlays and any pin selection.
      this.closeAdditionalMenus({preserveFocus});
      this.onCancelGeometrySearch();
      this.closeAll({preserveFocus});
      this.onResetPinSelection();
    }
    preparePinSelection(){
      this.onCancelGeometrySearch();
      this.searchView.hide();
      // Keep the existing panel behavior (selection only hides them).
      this.element("layersPanel").classList.add("hidden");
      this.element("settingsPanel").classList.add("hidden");
      this.basemapMenu.close();
      this.pinInfoMenu?.close();
    }
    closeAll({preserveFocus}={}){
      this.searchView.hide();
      this.uiShell.closePanels();
      this.basemapMenu.close();
      this.uiShell.hideNotice();
      const dialog=this.element("deleteDialog");
      if(dialog.open)dialog.close("cancel");
      if(this.getMoveMode())this.onCancelMove();
      // Test state after cancel, exactly as the old composition flow did.
      if(this.getSelectedPinId()!==null||this.getMoveMode())this.onClearSelection();
      const active=this.document.activeElement;
      if(active&&active!==preserveFocus&&typeof active.blur==="function")active.blur();
    }
    togglePanel(id){
      this.basemapMenu.close();
      this.uiShell.togglePanel(id);
    }
    bindMapLaunchers(){
      if(this.launcherBinding)return;
      const selector=this.launcherSelector=[
        "#favoritesButton","#layersButton","#settingsButton","#transferButton","#transferExportButton","#basemapButton",
        "#pinInfoButton","#searchTypeButton","#refreshButton",
        "#labelsToggle","#mapObjectFilter",".pin-zoom-buttons button"
      ].join(",");
      const onClick=event=>{
        const button=event.target?.closest?.(selector);
        if(!button)return;
        const id=button.id;
        const open={
          favoritesButton:()=>this.getFavoritesOpen(),
          layersButton:()=>!this.element("layersPanel").classList.contains("hidden"),
          settingsButton:()=>!this.element("settingsPanel").classList.contains("hidden"),
          transferButton:()=>!this.element("transferPanel").classList.contains("hidden"),
          transferExportButton:()=>!this.element("transferPanel").classList.contains("hidden"),
          basemapButton:()=>!this.element("basemapMenu").classList.contains("hidden"),
          pinInfoButton:()=>!this.element("pinInfoMenu").classList.contains("hidden"),
          labelsToggle:()=>this.element("nameLabelMenu")?.classList.contains("hidden")===false
        };
        // The already-open launcher must receive its own toggle click.
        if(!(open[id]?.()))this.closeMapMenus();
      };
      // Capture phase is part of the contract: close competitors before
      // individual launcher listeners toggle their own panels.
      this.document.addEventListener("click",onClick,true);
      this.launcherBinding={onClick};
    }
    bind(){
      if(this.listeners.length)return;
      const listen=(node,type,handler)=>{
        node.addEventListener(type,handler);
        this.listeners.push({node,type,handler});
      };
      this.document.querySelectorAll("[data-close]").forEach(button=>
        listen(button,"click",()=>{
          if(button.dataset.close==="pinPanel"){this.closeAll();return;}
          this.uiShell.closePanel(button.dataset.close);
        })
      );
      const dialogAt=target=>target.matches?.("dialog[open]:modal")?target:
        this.document.querySelector?.("dialog[open][aria-modal=true]:not(:modal)");
      const isOutside=(dialog,event)=>{
        const rect=dialog.getBoundingClientRect();
        return event.clientX<rect.left||event.clientX>rect.right||
          event.clientY<rect.top||event.clientY>rect.bottom;
      };
      let pressedBackdrop=null;
      listen(this.document,"click",event=>{
        const dialog=pressedBackdrop;
        pressedBackdrop=null;
        if(!dialog?.open||event.detail===0||dialog!==dialogAt(event.target)||!isOutside(dialog,event))return;
        const cancel=new this.document.defaultView.Event("cancel",{cancelable:true});
        if(dialog.dispatchEvent(cancel))dialog.close("cancel");
      });
      listen(this.document,"pointerdown",event=>{
        const dialog=dialogAt(event.target);
        // Only a gesture that began on an existing backdrop may dismiss it.
        // On iPad the launcher opens the fixed surface before click bubbles.
        pressedBackdrop=dialog&&!["quickMapRouteTarget","quickMapRouteEnd"].includes(dialog.id)&&isOutside(dialog,event)?dialog:null;
        // The map gesture controller handles the map itself, including drag
        // and touch suppression. Header and surrounding app surfaces also
        // dismiss a panel, while its related menus retain the owning dialog.
        const target=event.target;
        const panels="#pinPanel,#geometryEditor,#settingsPanel,#layersPanel,#pinMobileNoteEditor";
        if(!dialog&&target.closest?.("#app")&&
          !(this.launcherSelector&&target.closest(this.launcherSelector))&&!target.closest(
          panels+",#map,#favoritesPanel,#pinLayerMenu,#notesMapReturn,#searchForm,#searchResults,dialog[open]")&&
          ["pinPanel","geometryEditor","settingsPanel","layersPanel"].some(id=>
            this.element(id)?.classList.contains("hidden")===false)){
          this.closeMapMenus();
        }

        if(this.searchView.isVisible()&&!event.target.closest("#searchResults, #searchForm")){
          this.searchView.hide();
          this.onCancelGeometrySearch();
        }
      });
    }
    dispose(){
      for(const {node,type,handler} of this.listeners)node.removeEventListener(type,handler);
      this.listeners=[];
      if(this.launcherBinding){
        this.document.removeEventListener("click",this.launcherBinding.onClick,true);
        this.launcherBinding=null;
      }
    }
  }
  root.Pin2MapMapOverlayCoordinator=MapOverlayCoordinator;
  if(typeof module!=="undefined"&&module.exports)module.exports=MapOverlayCoordinator;
})(typeof window!=="undefined"?window:globalThis);
