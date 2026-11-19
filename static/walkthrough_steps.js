/* Showcase descriptors. Real controls are visual anchors. Each demo owns its state. */
window.tarvxTourSteps = [
    {
        title: "Your AI, Your Rules",
        target: "#model-selector",
        text: "Choose an eligible model from Gemini, GroqCloud or OpenRouter. Set account-wide backups under Tools → Models & Fallback, or add an optional personal key under My API Keys.",
        demo: "models", tools: "models"
    },
    {
        title: "Turn Ideas Into Better Prompts",
        target: ".prompt-assistance",
        text: "Use Improve Prompt beside the composer to refine a draft, add Suggestions, or use Undo and edit it yourself. Improving a prompt outside the tour can use the selected provider’s quota.",
        demo: "prompt"
    },
    {
        title: "Let TARVX Handle Repetition",
        target: "#tools-toggle",
        text: "Save messages in Tools → Quick Prompts for reuse. With Auto Repeat, choose when to start or stop a run. It runs in your browser tab and can use provider quota.",
        demo: "tools", tools: "all"
    },
    {
        title: "Give Conversations Memory",
        target: "#projects-heading",
        text: "Group related chats in sidebar Projects. In Memory, Chat Memory applies to one chat, and Project Memory applies within its project.",
        demo: "memory", reveal: "sidebar"
    },
    {
        title: "Work With Your Files",
        target: "#workspace-launch",
        text: "Open Common Dropbox from Memory or Project Dropbox from a project. Select a file and review who can receive it. File access requires fresh consent for one send.",
        demo: "dropbox", reveal: "account"
    },
    {
        title: "Stay in Control of Responses",
        text: "Use the controls beside a saved exchange to copy a reply, regenerate it or switch between response versions. Sent prompts can be edited or deleted where available, with confirmation before deletion.",
        demo: "responses", target: ".ai-message-actions"
    },
    {
        title: "Navigate Without Losing Context",
        target: "#conversation-search",
        text: "Search in the sidebar to jump to and highlight a match, or move between prompts in a chat. Drafts stay separate per chat in this browser tab. Find shortcuts under Tools or press Alt + /.",
        demo: "navigation", reveal: "sidebar", tools: "shortcuts"
    },
    {
        title: "Speak, Listen, Continue",
        target: "#voice-start",
        text: "Use the composer microphone for up to 60 seconds. Review its editable transcription before sending anything. Read Aloud is available on eligible replies.",
        demo: "audio"
    },
    {
        title: "Make TARVX Yours",
        target: "#account-menu",
        text: "Use Dashboard → Profile to choose your theme, response tone and welcome messages. Settings lets you choose the voice transcription model. Feedback & Support is in the account menu.",
        demo: "preferences", reveal: "account"
    }
];
