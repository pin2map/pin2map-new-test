"use strict";
/* Pure presentation mapping; all displayed text is escaped before HTML.
 * Geometry, markers and Leaflet ownership remain in the map adapter.
 */
(function(root){
  const escapeHtml=value=>String(value).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const temperatureScale=[
    [-16,"p2m-wx-black","Schwarz","−16 °C und kälter"],[-6,"p2m-wx-darkblue","Königsblau","−15 °C bis −6 °C"],
    [0,"p2m-wx-cold","Hellblau","−5 °C bis 0 °C"],[12,"p2m-wx-darkgreen","Dunkelgrün","1 °C bis 12 °C"],
    [18,"p2m-wx-lightgreen","Grün","13 °C bis 18 °C"],[26,"p2m-wx-warm","Sand / Ocker","19 °C bis 26 °C"],
    [32,"p2m-wx-hot","Rot","27 °C bis 32 °C"],[Infinity,"p2m-wx-veryhot","Violett","33 °C und wärmer"]
  ];
  function temperatureClass(value){
    if(!Number.isFinite(value))return "";
    return temperatureScale.find(([max])=>Math.round(value)<=max)[1];
  }
  function renderTemperatureLegend(legend){
    const doc=legend.ownerDocument;
    legend.replaceChildren(...temperatureScale.map(([,className,name,range])=>{
      const row=doc.createElement("div"),title=doc.createElement("dt");
      const swatch=doc.createElement("span"),description=doc.createElement("dd");
      swatch.className=className;swatch.setAttribute("aria-hidden","true");
      title.append(swatch,doc.createTextNode(name));
      description.textContent=range;
      row.append(title,description);
      return row;
    }));
  }
  const MONTH_NAMES=Object.freeze(["Jan","Feb","Mär","Apr","Mai","Jun","Jul","Aug","Sep","Okt","Nov","Dez"]);
  function labelMarkup(data,{getIconSvg=()=>""}={}){
    if(!data||!data.mode||data.mode==="off"||(data.text===""&&!data.icon))return "";
    const type=data.mode;
    let content=escapeHtml(data.text??"");
    if(type==="temperature")content='<span class="'+temperatureClass(data.value)+'">'+content+'</span>';
    if((type==="daily"||type==="sun")&&Array.isArray(data.parts)){
      const classes=type==="daily"?["p2m-label-min","p2m-label-max"]:["p2m-label-rise","p2m-label-set"];
      content=data.parts.map((value,i)=>'<span class="p2m-label-half '+classes[i]+'">'+(type==="daily"&&Number.isFinite(data.temperatures?.[i])?'<span class="'+temperatureClass(data.temperatures[i])+'">'+escapeHtml(value)+'</span>':escapeHtml(value))+'</span>').join("");
    }
    if(type==="precipitation"&&data.period&&data.period!=="today"){
      const month=data.period==="year"?"Jahr":MONTH_NAMES[Number(data.period)-1]||"";
      content='<span class="p2m-info-month-prefix">Ø '+escapeHtml(month)+'</span>'+content;
    }
    if((type==="daily"||type==="sun")&&data.period&&data.period!=="today"){
      const period=Number(data.period);
      const monthLabel=MONTH_NAMES[period-1]||"";
      const prefix=type==="sun"?"15. "+monthLabel:"Ø "+monthLabel;
      content='<span class="p2m-info-month-prefix">'+escapeHtml(prefix)+'</span>'+content;
    }
    if(type==="precipitation"){
      const numberText=escapeHtml(data.text??"");
      const prefix=data.period&&data.period!=="today"
        ?'<span class="p2m-info-month-prefix">Ø '+escapeHtml(data.period==="year"?"Jahr":MONTH_NAMES[Number(data.period)-1]||"")+'</span>'
        :"";
      content=prefix+'<span class="p2m-precipitation-value">'+numberText+'</span>';
    }
    if(type==="zone"&&data.icon){
      // SVG is produced only by the bundled, trusted offline Lucide catalog.
      const safeIcons=["rotate-cw-clock","rotate-ccw-clock","clock-check"];
      if(safeIcons.includes(data.icon)){
        content='<span class="p2m-zone-information">'+
          getIconSvg(data.icon)+'<span>'+escapeHtml(data.text??"")+'</span></span>';
      }
    }
    const kind=type==="temperature"?" p2m-temperature-label":type==="daily"?" p2m-daily-label":type==="sun"?" p2m-sun-label":type==="precipitation"?" p2m-precipitation-label":"";
    return '<span class="elevation-label'+kind+'">'+content+'</span>';
  }
  const api=Object.freeze({escapeHtml,temperatureClass,renderTemperatureLegend,labelMarkup});
  root.Pin2MapPinInfoLabel=api;
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(typeof window!=="undefined"?window:globalThis);
