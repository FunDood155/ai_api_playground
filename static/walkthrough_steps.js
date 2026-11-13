/* Edit/reorder this list to change the tour. Navigation derives from its length. */
window.tarvxTourSteps = [
    {title: "Your conversations", target: "#conversation-sidebar", sidebar: true, interaction: "scroll",
        text: "Scroll your saved conversations here. Opening or changing a chat stays paused during the tour."},
    {title: "New Chat", target: ".new-chat", sidebar: true, interaction: "new-chat",
        text: "Try this control to see where a fresh chat starts. During the tour your current draft stays in place."},
    {title: "Find a conversation", target: "#conversation-search", sidebar: true, interaction: "search",
        text: "Try searching saved chats and messages. Your original search returns after this step. New accounts can have no results."},
    {title: "Write a message", target: ".prompt-composer", interaction: "composer",
        text: "Try typing a draft here. Send and Enter are paused for the tour; Shift+Enter adds a line. Your draft is kept."},
    {title: "Choose a model", target: "#model-selector", interaction: "model",
        text: "Open the model list to explore your choices. Tour selections are temporary and return to your original model."},
    {title: "Fallback settings", target: "#fallback-settings-toggle", interaction: "fallback",
        text: "Open or close the backup panel and inspect its options. Temporary choices are restored after this step."},
    {title: "Your account and help", target: "#account-trigger", sidebar: true, interaction: "account",
        text: "Open this menu to find Dashboard and Help & About. Menu actions are paused for the tour. Exports appear once a chat exists."}
];
