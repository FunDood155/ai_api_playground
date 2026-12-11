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
    },
    {
        title: "Plan Your Day",
        target: "#sidebar-today",
        text: "Today shows your overdue, due-today, upcoming and completed tasks. Set your timezone in Profile so date-based requests use your local day.",
        reveal: "sidebar", assistantOnly: true
    },
    {
        title: "Manage Tasks & Approvals",
        target: "#sidebar-tasks",
        text: "Create, update and complete tasks directly in Tasks, or ask the assistant: ‘Create a task named Review notes, due tomorrow.’ Review pending approvals and activity in Tasks. Proposals expire after 15 minutes.",
        reveal: "sidebar", assistantOnly: true
    },
    {
        title: "Choose Assistant Permissions",
        target: "#account-dashboard",
        text: "Dashboard → Profile → Personal assistant lets you enable tools, capture, recall, retrieval and indexing separately. Writes request approval by default. Other modes permit eligible explicit actions; model-interpreted writes still require review.",
        reveal: "account", assistantOnly: true
    },
    {
        title: "Remember What Matters",
        target: "#workspace-launch",
        text: "Open Memory → Personal Memory for preferences, personal facts and general instructions. Project Memory stores project facts, instructions, decisions and workflows. With capture consent, try ‘Remember that I prefer concise explanations.’ Recall is opt-in.",
        reveal: "account", assistantOnly: true
    },
    {
        title: "Find Answers in Your Knowledge",
        target: "#workspace-launch",
        text: "In Common or Project Dropbox, separately authorize indexing of an exact file version. With knowledge retrieval enabled, ask ‘Search my documents for the exam schedule’ or request a cited answer. Indexed memories need separate consent. Uploading or attaching alone does not authorize indexing.",
        reveal: "account", assistantOnly: true
    }
];
