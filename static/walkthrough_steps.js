/* Edit/reorder this list to change the tour. Navigation derives from its length. */
window.tarvxTourSteps = [
    {title: "Your conversations", target: "#conversation-sidebar", sidebar: true,
        text: "Your saved conversations appear here as you create them."},
    {title: "New Chat", target: ".new-chat", sidebar: true,
        text: "Begin a fresh chat here. Your unsent drafts stay with their own conversations."},
    {title: "Find a conversation", target: "#conversation-search", sidebar: true,
        text: "Search saved chats and messages. A new account has nothing to search yet."},
    {title: "Write a message", target: ".prompt-composer",
        text: "Type here when you're ready. Enter sends, while Shift+Enter adds a new line. This tour sends nothing."},
    {title: "Choose a model", target: "#model-selector",
        text: "Choose the preferred Gemini model for your chat. You can leave it as it is during the tour."},
    {title: "Fallback settings", target: "#fallback-settings-toggle",
        text: "Optional compatible backups can handle eligible model errors. Open these settings later to review your choices."},
    {title: "Your account and help", target: "#account-trigger", sidebar: true,
        text: "Find Dashboard, Profile and Help & About here. Reopen this tour from Help or Profile. Exports become available once a chat exists."}
];
