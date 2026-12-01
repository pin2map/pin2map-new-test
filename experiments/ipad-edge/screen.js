"use strict";

const legacy = new URLSearchParams(location.search).get("frame") === "legacy";
document.documentElement.dataset.mode = legacy ? "legacy" : "new";
document.querySelector("#mode").textContent = legacy ? "Rahmen der Vorgänger-App" : "Rahmen von NEW";
document.querySelector("#switch").href = legacy ? "./" : "?frame=legacy";

const entry = document.querySelector("#entry");
document.querySelector("#done").addEventListener("pointerdown", event => event.preventDefault());
document.querySelector("#done").addEventListener("click", () => entry.blur());

let frameWidth = 0;
let frameHeight = 0;
function syncFrame(){
  const viewport = window.visualViewport;
  const width = Math.round(viewport?.width || innerWidth);
  const height = Math.round(viewport?.height || innerHeight);
  const editing = document.activeElement.matches("input, textarea");
  if(frameHeight && (editing || (height < frameHeight - 90 && Math.abs(width - frameWidth) <= 80))) return;
  frameWidth = width;
  frameHeight = height;
  const style = document.documentElement.style;
  style.setProperty("--frame-width", width + "px");
  style.setProperty("--frame-height", height + "px");
}
syncFrame();
window.addEventListener("resize", syncFrame);
visualViewport?.addEventListener("resize", syncFrame);
visualViewport?.addEventListener("scroll", syncFrame);
document.addEventListener("focusout", () => setTimeout(syncFrame, 250));

navigator.serviceWorker?.register("./sw.js").catch(error => console.error(error));
