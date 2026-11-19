/* Showcase descriptors. Targets are visual anchors only and are never activated. */
window.tarvxTourSteps = [
    {
        title: "Your AI, Your Rules",
        target: "#model-selector",
        text: "Choose an eligible model from Gemini, GroqCloud or OpenRouter. Set account-wide backups under Tools → Models & Fallback, or add an optional personal key under My API Keys.",
        preview: ["Model choice", "Fallback plan", "Optional personal keys"]
    },
    {
        title: "Turn Ideas Into Better Prompts",
        target: "#improve-prompt",
        text: "Use Improve Prompt beside the composer to refine a draft, add Suggestions, or use Undo and edit it yourself. Improving a prompt outside the tour can use the selected provider’s quota.",
        preview: ["Draft", "Improve Prompt or Suggestions", "Edit or Undo"]
    },
    {
        title: "Let TARVX Handle Repetition",
        target: "#tools-toggle",
        text: "Save messages in Tools → Quick Prompts for reuse. With Auto Repeat, choose when to start or stop a run. It runs in your browser tab and can use provider quota.",
        preview: ["Quick Prompts", "Auto Repeat", "Start and Stop"]
    },
    {
        title: "Give Conversations Memory",
        target: "#sidebar-project-new",
        text: "Group related chats in sidebar Projects. In Memory, Chat Memory applies to one chat, and Project Memory applies within its project.",
        preview: ["Chat Memory · one chat", "Project Memory · one project"]
    },
    {
        title: "Work With Your Files",
        text: "Open Common Dropbox from Memory or Project Dropbox from a project. Select a file and review who can receive it. File access requires fresh consent for one send.",
        preview: ["Choose a file", "Review consent", "One send"]
    },
    {
        title: "Stay in Control of Responses",
        text: "Use the controls beside a saved exchange to copy a reply, regenerate it or switch between response versions. Sent prompts can be edited or deleted where available, with confirmation before deletion.",
        preview: ["Saved exchange", "Regenerate", "Browse versions"]
    },
    {
        title: "Navigate Without Losing Context",
        target: "#conversation-search",
        text: "Search in the sidebar to jump to and highlight a match, or move between prompts in a chat. Drafts stay separate per chat in this browser tab. Find shortcuts under Tools or press Alt + /.",
        preview: ["Search", "Jump to a match", "Return to your draft"]
    },
    {
        title: "Speak, Listen, Continue",
        target: "#voice-start",
        text: "Use the composer microphone for up to 60 seconds. Review its editable transcription before sending anything. Read Aloud is available on eligible replies.",
        preview: ["Voice Input", "Editable draft", "Read Aloud on eligible replies"]
    },
    {
        title: "Make TARVX Yours",
        target: "#account-trigger",
        text: "Use Dashboard → Profile to choose your theme, response tone and welcome messages. Settings lets you choose the voice transcription model. Feedback & Support is in the account menu.",
        preview: ["Theme", "Response tone", "Welcome messages"]
    }
];
