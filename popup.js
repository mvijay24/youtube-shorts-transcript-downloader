document.getElementById('downloadBtn').addEventListener('click', () => {
  // Get the current active tab
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const activeTab = tabs[0];
    // Send a message to the content script in that tab
    chrome.tabs.sendMessage(activeTab.id, { action: "download_transcript" });
  });
});