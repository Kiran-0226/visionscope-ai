console.log("VisionScope AI background service worker started");

chrome.runtime.onInstalled.addListener(() => {
  console.log("VisionScope AI installed successfully");
});