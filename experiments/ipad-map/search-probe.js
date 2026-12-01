"use strict";

const search = document.querySelector("#searchInput");
const menuButton = document.querySelector("#ipadProbeMenu");
const focusButton = document.querySelector("#ipadProbeFocus");

for(const button of [menuButton, focusButton]){
  button.addEventListener("pointerdown", event => event.preventDefault());
}

menuButton.addEventListener("click", () => {
  search.dispatchEvent(new PointerEvent("pointerdown", {bubbles:true}));
  search.dispatchEvent(new MouseEvent("click", {bubbles:true}));
});

focusButton.addEventListener("click", () => {
  // Focus the real field within the user gesture, without its app focus handler.
  const suppressSearchMenu = event => {
    if(event.target === search) event.stopImmediatePropagation();
  };
  document.addEventListener("focus", suppressSearchMenu, true);
  try {
    search.focus();
  } finally {
    document.removeEventListener("focus", suppressSearchMenu, true);
  }
});
