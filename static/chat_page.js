// This classic script runs at the end of the chat page so inline handlers
// and deferred companion scripts see the same browser globals as before.
const chatPageConfig = JSON.parse(document.getElementById("chat-page-config").textContent);
if (
    !chatPageConfig ||
    !["number", "string"].includes(typeof chatPageConfig.userId) ||
    typeof chatPageConfig.csrfToken !== "string" ||
    !chatPageConfig.modelCatalog ||
    typeof chatPageConfig.modelCatalog !== "object" ||
    Array.isArray(chatPageConfig.modelCatalog) ||
    !Array.isArray(chatPageConfig.automaticBackupOrder) ||
    typeof chatPageConfig.fallbackMode !== "string" ||
    !Array.isArray(chatPageConfig.fallbackModels)
) {
    throw new Error("Invalid chat page configuration.");
}

    // -------------------------
    // Export conversation menu
    // -------------------------

    const exportMenu = document.getElementById("export-menu");


    const exportModeSelect = document.getElementById("export-mode");


    // -------------------------
    // Date-range export
    // -------------------------

    const exportDateFrom = document.getElementById(
        "export-date-from"
    );

    const exportDateTo = document.getElementById(
        "export-date-to"
    );

    const selectedExportDateFrom = document.getElementById(
        "selected-export-from"
    );

    const selectedExportDateTo = document.getElementById(
        "selected-export-to"
    );

    const exportDateError = document.getElementById(
        "export-date-error"
    );

    function appendExportDateParams(params) {
        const from = exportDateFrom.value;
        const to = exportDateTo.value;

        if (
            !exportDateFrom.validity.valid ||
            !exportDateTo.validity.valid
        ) {
            throw new Error("Please enter valid dates.");
        }

        if (from && to && from > to) {
            throw new Error(
                "From date must be on or before To date."
            );
        }

        if (from) {
            const start = new Date(from + "T00:00:00");

            if (Number.isNaN(start.getTime())) {
                throw new Error("Invalid From date.");
            }

            params.set("start_utc", start.toISOString());
        }

        if (to) {
            const end = new Date(to + "T00:00:00");

            if (Number.isNaN(end.getTime())) {
                throw new Error("Invalid To date.");
            }

            // End date is inclusive for the user.
            // Backend end boundary is exclusive.
            end.setDate(end.getDate() + 1);

            params.set("end_utc", end.toISOString());
        }

        return params;
    }


    function getExportFilename(response, fallback) {
        const disposition =
            response.headers.get("Content-Disposition") || "";

        const match = disposition.match(
            /(?:^|;)\s*filename="?([^";]+)"?/i
        );

        return match ? match[1] : fallback;
    }

    
    function updateExportLinks(conversationId) {
        if (!conversationId) {
            return;
        }

        const mode = exportModeSelect.value;
        const dateParams = new URLSearchParams();

        let dateError = null;

        try {
            appendExportDateParams(dateParams);
        } catch (error) {
            dateError = error.message;
        }

        exportDateError.textContent = dateError || "";
        exportDateError.hidden = !dateError;

        ["txt", "md", "pdf", "json"].forEach(function (format) {
            const link = document.getElementById(
                "export-" + format
            );

            if (dateError) {
                link.removeAttribute("href");
                link.setAttribute("aria-disabled", "true");
                return;
            }

            link.removeAttribute("aria-disabled");

            const params = new URLSearchParams(dateParams);

            params.set("format", format);
            params.set("mode", mode);

            link.href =
                "/export-conversation/" +
                encodeURIComponent(conversationId) +
                "?" +
                params.toString();
        });

        document.getElementById(
            "preview-full-export"
        ).disabled = Boolean(dateError);
    }


    // Update downloads when the user changes export mode
    exportModeSelect.addEventListener("change", function () {

        const conversationId = document.getElementById(
            "conversation-id"
        ).value;

        updateExportLinks(conversationId);
    });

    // Initialize links for an existing conversation
    updateExportLinks(
        document.getElementById("conversation-id").value
    );



    // -------------------------
    // Mode-first selected export
    // -------------------------

    const selectedExportDialog = document.getElementById(
        "selected-export-dialog"
    );

    const selectedExportList = document.getElementById(
        "selected-export-message-list"
    );

    const selectedExportStatus = document.getElementById(
        "selected-export-status"
    );

    const selectedExportMode = document.getElementById(
        "selected-export-mode"
    );

    const selectedExportButtons = Array.from(
        document.querySelectorAll("[data-selected-format]")
    );
    const previewSelectedButton = document.getElementById(
        "preview-selected-export"
    );

    const selectAllButton = document.getElementById(
        "selected-export-all"
    );

    const clearButton = document.getElementById(
        "selected-export-clear"
    );

    let selectionRequestVersion = 0;
    let selectionBusy = false;

    function getSelectedGroupIds() {
        return Array.from(
            selectedExportList.querySelectorAll(
                'input[type="checkbox"]:checked'
            )
        ).map(checkbox => checkbox.value);
    }

    function updateSelectedCount() {
        const total = selectedExportList.querySelectorAll(
            'input[type="checkbox"]'
        ).length;

        const count = getSelectedGroupIds().length;

        selectedExportStatus.textContent =
            count + " of " + total + " entries selected";

        selectedExportButtons.forEach(button => {
            button.disabled = selectionBusy || count === 0;
        });
        previewSelectedButton.disabled =
        selectionBusy || count === 0;
    }

    function renderSelectableGroups(groups) {
        selectedExportList.replaceChildren();

        groups.forEach(function (group) {
            const label = document.createElement("label");
            label.className = "selected-export-item";

            const checkbox = document.createElement("input");
            checkbox.type = "checkbox";
            checkbox.value = String(group.id);

            const details = document.createElement("span");
            details.className = "selected-export-item-details";

            const heading = document.createElement("strong");

            if (group.kind === "exchange") {
                heading.textContent =
                    "Completed exchange #" + group.id;
            } else {
                const first = group.messages[0];
                const role = first.role === "user" ? "You" : "AI";

                heading.textContent =
                    role + " #" + group.id +
                    (first.status ? " — " + first.status : "");
            }

            details.appendChild(heading);

            // One checkbox can represent both sides of an exchange.
            group.messages.forEach(function (message) {
                const preview = document.createElement("span");

                const role = message.role === "user"
                    ? "You"
                    : "AI";

                preview.textContent =
                    role + ": " +
                    (message.preview || "(Empty message)");

                details.appendChild(preview);
            });

            label.append(checkbox, details);
            selectedExportList.appendChild(label);
        });

        if (groups.length === 0) {
            previewSelectedButton.disabled = true;
            selectedExportStatus.textContent =
                "No entries available in this export mode.";

            selectedExportButtons.forEach(button => {
                button.disabled = true;
            });
        } else {
            updateSelectedCount();
        }
    }

    async function loadSelectableGroups() {
        const conversationId = document.getElementById(
            "conversation-id"
        ).value;

        if (!conversationId) {
            selectedExportStatus.textContent =
                "No conversation selected.";
            return;
        }

        // Ignore responses from older requests if the user
        // changes export mode before loading finishes.
        const requestVersion = ++selectionRequestVersion;

        selectedExportList.replaceChildren();
        selectedExportStatus.textContent = "Loading messages...";

        selectedExportButtons.forEach(button => {
            button.disabled = true;
        });

        previewSelectedButton.disabled = true;

        selectAllButton.disabled = true;
        clearButton.disabled = true;

        const params = new URLSearchParams({
            mode: selectedExportMode.value
        });

        try {
            appendExportDateParams(params);
        } catch (error) {
            selectedExportStatus.textContent = error.message;
            return;
        }

        try {
            const response = await fetch(
                "/export-conversation/" +
                encodeURIComponent(conversationId) +
                "/messages?" +
                params.toString()
            );

            if (!response.ok) {
                let errorMessage =
                    "Unable to load messages (HTTP " +
                    response.status + ").";

                if (response.headers.get("content-type")?.includes(
                    "application/json"
                )) {
                    const data = await response.json();
                    errorMessage = data.error || errorMessage;
                }

                throw new Error(errorMessage);
            }

            const data = await response.json();

            if (!Array.isArray(data.items)) {
                throw new Error(
                    "The server returned an invalid message list."
                );
            }

            if (
                requestVersion !== selectionRequestVersion ||
                !selectedExportDialog.open
            ) {
                return;
            }

            renderSelectableGroups(data.items);

            selectAllButton.disabled = false;
            clearButton.disabled = false;

        } catch (error) {
            if (requestVersion !== selectionRequestVersion) {
                return;
            }

            selectedExportStatus.textContent =
                error.message || "Unable to load messages.";
        }
    }

    // Keep both date-picker pairs synchronized.
    function synchronizeExportDates(changedInSelection) {
        if (changedInSelection) {
            exportDateFrom.value = selectedExportDateFrom.value;
            exportDateTo.value = selectedExportDateTo.value;
        } else {
            selectedExportDateFrom.value = exportDateFrom.value;
            selectedExportDateTo.value = exportDateTo.value;
        }

        updateExportLinks(
            document.getElementById("conversation-id").value
        );

        // Changing the date invalidates the old selection list.
        if (selectedExportDialog.open) {
            loadSelectableGroups();
        }
    }

    [exportDateFrom, exportDateTo].forEach(function (input) {
        input.addEventListener("change", function () {
            synchronizeExportDates(false);
        });
    });

    [
        selectedExportDateFrom,
        selectedExportDateTo
    ].forEach(function (input) {
        input.addEventListener("change", function () {
            synchronizeExportDates(true);
        });
    });

    document.getElementById(
        "select-messages-button"
    ).addEventListener("click", function () {
        selectedExportMode.value = exportModeSelect.value;

        selectedExportDateFrom.value = exportDateFrom.value;
        selectedExportDateTo.value = exportDateTo.value;

        selectedExportDialog.showModal();
        loadSelectableGroups();
    });

    document.getElementById(
        "selected-export-close"
    ).addEventListener("click", function () {
        selectedExportDialog.close();
    });

    selectedExportDialog.addEventListener("close", function () {
        selectionRequestVersion++;
    });

    // Switching modes reloads the filtered entries.
    selectedExportMode.addEventListener("change", function () {
        exportModeSelect.value = selectedExportMode.value;

        updateExportLinks(
            document.getElementById("conversation-id").value
        );

        loadSelectableGroups();
    });

    selectedExportList.addEventListener(
        "change",
        updateSelectedCount
    );

    selectAllButton.addEventListener("click", function () {
        selectedExportList.querySelectorAll(
            'input[type="checkbox"]'
        ).forEach(checkbox => {
            checkbox.checked = true;
        });

        updateSelectedCount();
    });

    clearButton.addEventListener("click", function () {
        selectedExportList.querySelectorAll(
            'input[type="checkbox"]'
        ).forEach(checkbox => {
            checkbox.checked = false;
        });

        updateSelectedCount();
    });

    async function downloadSelectedMessages(format) {
        const conversationId = document.getElementById(
            "conversation-id"
        ).value;

        const groupIds = getSelectedGroupIds();
        const mode = selectedExportMode.value;

        if (!conversationId || groupIds.length === 0 || selectionBusy) {
            return;
        }

        const params = new URLSearchParams({
            format: format,
            mode: mode
        });

        try {
            appendExportDateParams(params);
        } catch (error) {
            selectedExportStatus.textContent = error.message;
            return;
        }

        selectionBusy = true;

        selectedExportButtons.forEach(button => {
            button.disabled = true;
        });

        selectedExportStatus.textContent = "Preparing download...";

        const body = new URLSearchParams();
        body.set("csrf_token", csrfToken);
        body.append("selection", "selected");

        groupIds.forEach(id => {
            body.append("group_ids", id);
        });

        try {
            const response = await fetch(
                "/export-conversation/" +
                encodeURIComponent(conversationId) +
                "?" +
                params.toString(),
                {
                    method: "POST",
                    body: body
                }
            );

            if (!response.ok) {
                const message = await response.text();

                throw new Error(
                    message || "Export failed (HTTP " +
                    response.status + ")."
                );
            }

            const type = response.headers.get("content-type") || "";

            if (
                (format === "pdf" && !type.includes("application/pdf")) ||
                (format === "json" && !type.includes("application/json")) ||
                (format !== "pdf" && format !== "json" && !type.startsWith("text/"))
            ) {
                throw new Error(
                    "Unexpected server response. Please log in again."
                );
            }

            const blob = await response.blob();
            const url = URL.createObjectURL(blob);

            const link = document.createElement("a");
            link.href = url;
            link.download = getExportFilename(
                response,
                "conversation-" + conversationId +
                "-" + mode + "-selected." + format
            );

            document.body.appendChild(link);
            link.click();
            link.remove();

            setTimeout(function () {
                URL.revokeObjectURL(url);
            }, 30000);

            selectedExportStatus.textContent =
                "Download started.";

        } catch (error) {
            selectedExportStatus.textContent =
                error.message || "Download failed.";
        } finally {
            selectionBusy = false;

            const hasSelection = getSelectedGroupIds().length > 0;

            selectedExportButtons.forEach(button => {
                button.disabled = !hasSelection;
            });
        }
    }

    selectedExportButtons.forEach(function (button) {
        button.addEventListener("click", function () {
            downloadSelectedMessages(
                button.dataset.selectedFormat
            );
        });
    });


    // -------------------------
    // Export preview
    // -------------------------

    const previewDialog = document.getElementById(
        "export-preview-dialog"
    );

    const previewFormat = document.getElementById(
        "export-preview-format"
    );

    const previewStatus = document.getElementById(
        "export-preview-status"
    );

    const previewPdf = document.getElementById(
        "export-preview-pdf"
    );

    const previewText = document.getElementById(
        "export-preview-text"
    );

    const previewDownload = document.getElementById(
        "export-preview-download"
    );

    let previewConversationId = null;
    let previewMode = "clean";
    let previewGroupIds = null;
    let previewReturnToSelection = false;

    let previewVersion = 0;
    let previewBlobUrl = null;
    let previewFilename = "";

    function clearPreviewFile() {
        previewPdf.hidden = true;
        previewPdf.removeAttribute("src");

        previewText.hidden = true;
        previewText.textContent = "";

        previewDownload.disabled = true;
        previewFilename = "";

        if (previewBlobUrl) {
            URL.revokeObjectURL(previewBlobUrl);
            previewBlobUrl = null;
        }
    }

    async function loadExportPreview() {
        const version = ++previewVersion;
        const format = previewFormat.value;
        const selected = previewGroupIds !== null;

        clearPreviewFile();

        previewStatus.textContent = "Preparing preview...";

        const params = new URLSearchParams({
            format: format,
            mode: previewMode
        });

        try {
            appendExportDateParams(params);
        } catch (error) {
            previewStatus.textContent = error.message;
            return;
        }        

        const url =
            "/export-conversation/" +
            encodeURIComponent(previewConversationId) +
            "?" +
            params.toString();

        const options = {
            method: selected ? "POST" : "GET",
            cache: "no-store"
        };

        if (selected) {
            const body = new URLSearchParams();
            body.append("selection", "selected");

            previewGroupIds.forEach(function (id) {
                body.append("group_ids", id);
            });

            body.set("csrf_token", csrfToken);
            options.body = body;
        }

        try {
            const response = await fetch(url, options);

            if (!response.ok) {
                const errorText = await response.text();

                throw new Error(
                    errorText.slice(0, 200) ||
                    "Preview failed (HTTP " + response.status + ")."
                );
            }

            const type = response.headers.get(
                "content-type"
            ) || "";

            const validType = format === "pdf"
                ? type.includes("application/pdf")
                : format === "json"
                    ? type.includes("application/json")
                    : type.startsWith("text/");

            if (!validType) {
                throw new Error(
                    "Unexpected response. Please check your login."
                );
            }

            const blob = await response.blob();

            if (
                version !== previewVersion ||
                !previewDialog.open
            ) {
                return;
            }

            // Preview the exact bytes returned by the export route.
            const blobUrl = URL.createObjectURL(blob);
            previewBlobUrl = blobUrl;

            previewFilename = getExportFilename(
                response,
                "conversation-" +
                previewConversationId +
                "-" +
                previewMode +
                (selected ? "-selected" : "") +
                "." +
                format
            );

            if (format === "pdf") {
                previewPdf.src = blobUrl;
                previewPdf.hidden = false;
            } else {
                const text = await blob.text();

                if (version !== previewVersion) {
                    return;
                }

                // Show JSON in a readable, safely escaped text preview.
                // Keep download bytes identical to the server response.
                if (format === "json") {
                    const parsed = JSON.parse(text);
                    previewText.textContent = JSON.stringify(parsed, null, 2);
                } else {
                    previewText.textContent = text;
                }
                previewText.hidden = false;
            }

            const modeNames = {
                clean: "Clean",
                complete: "Complete history",
                successful: "Successful only"
            };

            previewStatus.textContent =
                modeNames[previewMode] +
                " · " +
                (selected ? "Selected messages" : "Full conversation") +
                " · " +
                format.toUpperCase();

            previewDownload.disabled = false;

        } catch (error) {
            if (version !== previewVersion) {
                return;
            }

            clearPreviewFile();

            previewStatus.textContent =
                error.message || "Unable to generate preview.";
        }
    }

    // Preview the complete conversation.
    document.getElementById(
        "preview-full-export"
    ).addEventListener("click", function () {
        const conversationId = document.getElementById(
            "conversation-id"
        ).value;

        if (!conversationId) {
            return;
        }

        previewConversationId = conversationId;
        previewMode = exportModeSelect.value;
        previewGroupIds = null;
        previewReturnToSelection = false;

        previewFormat.value = "pdf";
        previewDialog.showModal();
        loadExportPreview();
    });

    // Preview the selected conversation entries.
    previewSelectedButton.addEventListener("click", function () {
        const ids = getSelectedGroupIds();

        if (ids.length === 0 || selectionBusy) {
            return;
        }

        previewConversationId = document.getElementById(
            "conversation-id"
        ).value;

        previewMode = selectedExportMode.value;

        // Snapshot the selected IDs before opening the preview.
        previewGroupIds = [...ids];
        previewReturnToSelection = true;

        previewFormat.value = "pdf";

        selectedExportDialog.close();
        previewDialog.showModal();

        loadExportPreview();
    });

    // Changing the format regenerates the preview.
    previewFormat.addEventListener("change", function () {
        loadExportPreview();
    });

    // Download the same file already being previewed.
    previewDownload.addEventListener("click", function () {
        if (!previewBlobUrl || !previewFilename) {
            return;
        }

        const link = document.createElement("a");

        link.href = previewBlobUrl;
        link.download = previewFilename;

        document.body.appendChild(link);
        link.click();
        link.remove();
    });

    function closeExportPreview() {
        previewDialog.close();
    }

    document.getElementById(
        "export-preview-close"
    ).addEventListener("click", closeExportPreview);

    document.getElementById(
        "export-preview-back"
    ).addEventListener("click", closeExportPreview);

    previewDialog.addEventListener("close", function () {
        ++previewVersion;
        clearPreviewFile();

        // Return to the selection with checkboxes intact.
        if (previewReturnToSelection) {
            previewReturnToSelection = false;
            selectedExportDialog.showModal();
        }
    });


    // -------------------------
    // Title + message search
    // -------------------------

    const conversationSearch = document.getElementById(
        "conversation-search"
    );

    const searchEmpty = document.getElementById("search-empty");

    let searchTimer = null;
    let searchVersion = 0;
    // Remember this user's search within the current browser tab.
    const archivedSidebar = chatPageConfig.sidebarView === "archived";
    const sidebarSearchSuffix = archivedSidebar ? "-archived" : "";
    const searchStorageKey = "ai-playground-search-" + chatPageConfig.userId + sidebarSearchSuffix;

    const searchResultsKey =
    "ai-playground-results-" + chatPageConfig.userId + sidebarSearchSuffix;

    // Remember the chosen sender filter for this browser tab.
    const searchRoleKey =
        "ai-playground-role-" + chatPageConfig.userId + sidebarSearchSuffix;

    const searchRoleButtons = document.querySelectorAll(
        ".search-role-button"
    );

    function readSidebarSearch(key) {
        try { return sessionStorage.getItem(key); } catch (_) { return null; }
    }

    function storeSidebarSearch(key, value) {
        if (window.tarvxTourActive) return;
        try {
            if (value === undefined) sessionStorage.removeItem(key);
            else sessionStorage.setItem(key, value);
        } catch (_) { /* Keep search usable when tab storage is unavailable. */ }
    }

    let searchRole = readSidebarSearch(searchRoleKey) || "all";

    if (!["all", "user", "ai"].includes(searchRole)) {
        searchRole = "all";
    }

    // Show which filter is currently selected.
    function updateSearchRoleButtons() {
        searchRoleButtons.forEach(function (button) {
            const active = button.dataset.searchRole === searchRole;

            button.setAttribute("aria-pressed", String(active));
        });
    }

    updateSearchRoleButtons();
    conversationSearch.dataset.searchRole = searchRole;
    conversationSearch.dataset.searchPending = "false";

    // Change filter without changing the search keyword.
    searchRoleButtons.forEach(function (button) {
        button.addEventListener("click", function () {
            const nextRole = button.dataset.searchRole;

            if (nextRole === searchRole) {
                return;
            }

            searchRole = nextRole;

            storeSidebarSearch(searchRoleKey, searchRole);

            updateSearchRoleButtons();

            // Update search immediately when a filter is selected.
            updateConversationSearch(true);
        });
    });

    
    // Highlight matching words without using innerHTML.
    function highlightSearchText(container, text, query) {
        container.replaceChildren();

        if (!query) {
            container.textContent = text;
            return;
        }

        const source = text.toLowerCase();
        const keyword = query.toLowerCase();

        let cursor = 0;
        let position = source.indexOf(keyword);

        while (position !== -1) {
            container.appendChild(
                document.createTextNode(
                    text.slice(cursor, position)
                )
            );

            const mark = document.createElement("mark");
            mark.textContent = text.slice(
                position,
                position + query.length
            );

            container.appendChild(mark);

            cursor = position + query.length;
            position = source.indexOf(keyword, cursor);
        }

        container.appendChild(
            document.createTextNode(text.slice(cursor))
        );
    }

    // Display matching conversations and message previews.
    function displaySearchResults(
        query,
        messageIds = new Set(),
        previews = new Map(),
        searching = false,
        failed = false
    ) {
        document.dispatchEvent(new Event("sidebar-search-rendering"));
        const items = document.querySelectorAll(
            ".conversation-list .conversation-item"
        );

        let matchCount = 0;

        items.forEach(function (item) {
            const link = item.querySelector(
                ".conversation-row a"
            );

            if (!link) {
                return;
            }

            // Preserve original title even when highlighted.
            if (!link.dataset.searchOriginalTitle) {
                link.dataset.searchOriginalTitle =
                    link.textContent;
            }

            const originalTitle =
                link.dataset.searchOriginalTitle;

            const conversationId = item.dataset.conversationId;

            const matchesTitle = originalTitle
                .toLowerCase()
                .includes(query);

            const matchesMessage =
                messageIds.has(conversationId);

            const matches =
                query === "" ||
                matchesTitle ||
                matchesMessage;

            item.hidden = !matches;

            // Highlight keywords in conversation titles too.
            highlightSearchText(link, originalTitle, query);

            // Create a preview container only when needed.
            let preview = item.querySelector(
                ".search-match-preview"
            );

            const match = previews.get(conversationId);

            if (matches && match && query) {
                if (!preview) {
                    preview = document.createElement("a");
                    preview.className = "search-match-preview";

                    const renameForm = item.querySelector(
                        ".rename-form"
                    );

                    item.insertBefore(preview, renameForm);
                }

                    preview.hidden = false;

                    preview.href =
                        "/?conversation_id=" +
                        encodeURIComponent(conversationId) +
                        "&jump_message_id=" +
                        encodeURIComponent(match.message_id) +
                        "&jump_query=" +
                        encodeURIComponent(query) +
                        (archivedSidebar ? "&view=archived" : "");

                    preview.setAttribute(
                        "aria-label",
                        "Jump to matching message"
                    );

                    preview.replaceChildren();

                const role = document.createElement("span");
                role.className = "search-match-role";

                role.textContent =
                    match.role === "user"
                        ? "You · Matching message"
                        : "AI · Matching message";

                const excerpt = document.createElement("span");
                excerpt.className = "search-match-excerpt";

                highlightSearchText(
                    excerpt,
                    match.preview || "",
                    query
                );

                preview.append(role, excerpt);

            } else if (preview) {
                // Remove stale previews when search changes.
                preview.hidden = true;
                preview.replaceChildren();
            }

            if (matches) {
                matchCount++;
            }
        });

        document.querySelectorAll("[data-conversation-group]").forEach(group => {
            group.hidden = Boolean(query && !group.querySelector(".conversation-item:not([hidden])"));
        });

        window.tarvxSidebarProjects?.search(query);
        document.dispatchEvent(new Event("sidebar-search-rendered"));
        if (!query || matchCount > 0) {
            searchEmpty.hidden = true;
            return;
        }

        searchEmpty.hidden = false;

        if (searching) {
            searchEmpty.textContent = "Searching messages...";
        } else if (failed) {
            searchEmpty.textContent =
                "Message search unavailable.";
        } else {
            searchEmpty.textContent =
                "No matching conversations.";
        }
    }


    document.addEventListener("sidebar-projects-updated", () => updateConversationSearch());

    // Called whenever the search input changes
    function updateConversationSearch(immediate = false) {

        const query = conversationSearch.value
            .trim()
            .toLowerCase();
        
        // Show role filters only when a search is active.
        const roleFilters = document.querySelector(
            ".search-role-filters"
        );

        roleFilters.hidden = query.length < 2;

        // Keep separate cached results for All, You, and AI.
        const activeResultsKey = searchResultsKey + "-" + searchRole;

        // Keep the current search across conversation navigation.
        if (query) {
            storeSidebarSearch(
                searchStorageKey,
                conversationSearch.value
            );
        } else {
            storeSidebarSearch(searchStorageKey);

            // Reset the sender filter when search is cleared.
            searchRole = "all";
            storeSidebarSearch(searchRoleKey);
            updateSearchRoleButtons();

            // Clear results for every role when search is cleared.
            ["all", "user", "ai"].forEach(function (role) {
                storeSidebarSearch(searchResultsKey + "-" + role);
            });

            // Remove any cache stored by the older implementation.
            storeSidebarSearch(searchResultsKey);
        }

        // Publish only UI state for the one-shot sidebar scroll bridge.
        conversationSearch.dataset.searchRole = searchRole;
        conversationSearch.dataset.searchPending = String(query.length >= 2);

        // Cancel the previous scheduled search
        clearTimeout(searchTimer);

        // Used to ignore outdated responses
        const currentVersion = ++searchVersion;

        // Restore cached results immediately when the query matches.
        let cached = null;

        try {
            cached = JSON.parse(
                sessionStorage.getItem(activeResultsKey) || "null"
            );
        } catch (error) {
            cached = null;
        }

        const hasCache = (
            cached &&
            cached.query === query &&
            Array.isArray(cached.conversation_ids) &&
            Array.isArray(cached.matches)
        );

        const cachedIds = new Set(
            hasCache ? cached.conversation_ids.map(String) : []
        );

        const cachedPreviews = new Map();

        if (hasCache) {
            cached.matches.forEach(function (match) {
                cachedPreviews.set(
                    String(match.conversation_id),
                    match
                );
            });
        }

        displaySearchResults(
            query,
            cachedIds,
            cachedPreviews,
            query.length >= 2 && !hasCache
        );

        if (query.length < 2) {
            return;
        }

        // Wait until the user pauses typing
        searchTimer = setTimeout(async function () {

            try {
                const response = await fetch(
                    "/search-messages?q=" +
                    encodeURIComponent(query) +
                    "&role=" +
                    encodeURIComponent(searchRole) +
                    (archivedSidebar ? "&view=archived" : "")
                );

                if (!response.ok) {
                    throw new Error("Search request failed");
                }

                const data = await response.json();

                // Ignore older responses if the search has changed
                if (currentVersion !== searchVersion) {
                    return;
                }

                
                const matchingIds = new Set(
                    data.conversation_ids.map(String)
                );

                // Store the latest matching preview
                // for each conversation.
                const previews = new Map();

                (data.matches || []).forEach(function (match) {
                    previews.set(
                        String(match.conversation_id),
                        match
                    );
                });
                // Cache successful results for the next page navigation.
                try {
                    if (!window.tarvxTourActive) sessionStorage.setItem(
                        activeResultsKey,
                        JSON.stringify({
                            query: query,
                            conversation_ids: data.conversation_ids,
                            matches: data.matches || []
                        })
                    );
                } catch (error) {
                    // Search still works without caching.
                }

                // Display matching titles and previews.
                displaySearchResults(
                    query,
                    matchingIds,
                    previews
                );


            } catch (error) {

                if (currentVersion !== searchVersion) {
                    return;
                }

                console.error("Message search error:", error);

                // Title search remains usable
                displaySearchResults(
                    query,
                    new Set(),
                    new Map(),
                    false,
                    true
                );
            } finally {
                if (currentVersion === searchVersion) {
                    conversationSearch.dataset.searchPending = "false";
                    document.dispatchEvent(new Event("sidebar-search-settled"));
                }
            }

        }, immediate === true ? 0 : 300);
    }

    document.addEventListener("conversation-title-updated", function () {
        updateConversationSearch();
    });

    // Search as the user types
    conversationSearch.addEventListener(
        "input",
        updateConversationSearch
    );

    // Also detect the browser's built-in search clear action
    conversationSearch.addEventListener(
        "search",
        updateConversationSearch
    );

    // Escape clears an active search before closing the sidebar
    document.addEventListener("keydown", function (event) {

        if (
            event.key === "Escape" &&
            document.activeElement === conversationSearch &&
            conversationSearch.value !== ""
        ) {
            event.preventDefault();
            event.stopImmediatePropagation();

            conversationSearch.value = "";
            updateConversationSearch();
        }

    }, true);

    // Restore the previous search after page navigation.
    const savedConversationSearch =
        readSidebarSearch(searchStorageKey);

    if (savedConversationSearch) {
        conversationSearch.value = savedConversationSearch;

        // Display cached matches immediately, then refresh.
        updateConversationSearch(true);
    }

    // Reveal the sidebar after its initial filtering is applied.
    document.documentElement.classList.remove("restoring-search");

    // -------------------------
    // Readable message timestamps
    // -------------------------

    function formatMessageTime(value) {
        const date = new Date(value);

        if (Number.isNaN(date.getTime())) {
            return value;
        }

        const now = new Date();

        const today = new Date(
            now.getFullYear(),
            now.getMonth(),
            now.getDate()
        );

        const yesterday = new Date(today);
        yesterday.setDate(yesterday.getDate() - 1);

        const messageDay = new Date(
            date.getFullYear(),
            date.getMonth(),
            date.getDate()
        );

        let dateLabel;

        if (messageDay.getTime() === today.getTime()) {
            dateLabel = "Today";

        } else if (messageDay.getTime() === yesterday.getTime()) {
            dateLabel = "Yesterday";

        } else {
            const options = {
                month: "short",
                day: "numeric"
            };

            if (date.getFullYear() !== now.getFullYear()) {
                options.year = "numeric";
            }

            dateLabel = date.toLocaleDateString(undefined, options);
        }

        const timeLabel = date.toLocaleTimeString(undefined, {
            hour: "numeric",
            minute: "2-digit",
            hour12: true
        });

        return `${dateLabel}, ${timeLabel}`;
    }

    function formatTimestampElement(element) {
        const rawTimestamp = element.dateTime;
        const date = new Date(rawTimestamp);

        if (Number.isNaN(date.getTime())) {
            return;
        }

        element.textContent = formatMessageTime(rawTimestamp);

        // Hover to view the full local date and time
        element.title = date.toLocaleString(undefined, {
            dateStyle: "full",
            timeStyle: "long"
        });
    }

    // Format timestamps already saved in Supabase
    document.querySelectorAll("time.message-time").forEach(
        formatTimestampElement
    );

    // Create a timestamp for a new live message
    function createMessageTimestamp() {
        const element = document.createElement("time");

        element.className = "message-time";
        element.dateTime = new Date().toISOString();

        formatTimestampElement(element);

        return element;
    }

    // -------------------------
    // Markdown rendering
    // -------------------------

    const MESSAGE_COPY_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="8" y="8" width="14" height="14" rx="2"/><path d="M4 16a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2"/></svg>';
    const MESSAGE_CHECK_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
    const MESSAGE_COPY_ERROR_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v6m0 4h.01"/></svg>';

    const originalAiMarkdown = new WeakMap();

    function renderAiMarkdown(container, markdown) {
        const source = String(markdown ?? "");
        originalAiMarkdown.set(container, source);

        // Convert Markdown to HTML and sanitize it
        const html = marked.parse(source);
        container.innerHTML = DOMPurify.sanitize(html, {
            FORBID_TAGS: ["form", "button", "textarea", "select", "style", "iframe", "object", "embed"],
            FORBID_ATTR: ["style"]
        });

        // Enhance every code block
        container.querySelectorAll("pre").forEach(function (pre) {

            const code = pre.querySelector("code");

            if (!code) {
                return;
            }

            // Detect language, e.g. language-python
            const languageClass = Array.from(code.classList).find(
                className => className.startsWith("language-")
            );

            const language = languageClass
                ? languageClass.slice(9)
                : "Plain text";

            // Create the code-block container
            const wrapper = document.createElement("div");
            wrapper.className = "code-block";

            // Create header
            const header = document.createElement("div");
            header.className = "code-header";

            const languageLabel = document.createElement("span");
            languageLabel.className = "code-language";
            languageLabel.textContent = language;

            const copyButton = document.createElement("button");
            copyButton.type = "button";
            copyButton.className = "copy-code-button";
            copyButton.innerHTML = MESSAGE_COPY_ICON;
            copyButton.title = "Copy code";
            copyButton.setAttribute("aria-label", "Copy code");

            header.append(languageLabel, copyButton);

            // Wrap the existing pre element
            pre.parentNode.insertBefore(wrapper, pre);
            wrapper.append(header, pre);
        });
    }

    // Render previously saved AI responses
    const responses = document.querySelectorAll(".ai-response");

    responses.forEach(function (response) {
        renderAiMarkdown(response, response.textContent);
    });


    // Highlight the search keyword inside the target message.
    
    function highlightJumpKeywords(target, keyword) {
        const content = target.classList.contains("ai-message")
            ? target.querySelector(".ai-response")
            : target.querySelector("p");

        if (!content || !keyword) {
            return { firstMatch: null, cleanup: () => {} };
        }

        const search = keyword.toLowerCase();
        const walker = document.createTreeWalker(
            content,
            NodeFilter.SHOW_TEXT
        );

        const nodes = [];
        let node;

        while ((node = walker.nextNode())) {
            if (
                node.textContent.toLowerCase().includes(search) &&
                !node.parentElement.closest("button, script, style")
            ) {
                nodes.push(node);
            }
        }

        const marks = [];

        nodes.forEach(function (textNode) {
            const text = textNode.textContent;
            const lower = text.toLowerCase();
            const fragment = document.createDocumentFragment();

            let cursor = 0;
            let index = lower.indexOf(search);

            while (index !== -1) {
                fragment.appendChild(
                    document.createTextNode(
                        text.slice(cursor, index)
                    )
                );

                const mark = document.createElement("mark");
                mark.className = "search-jump-keyword";
                mark.textContent = text.slice(
                    index,
                    index + keyword.length
                );

                fragment.appendChild(mark);
                marks.push(mark);

                cursor = index + keyword.length;
                index = lower.indexOf(search, cursor);
            }

            fragment.appendChild(
                document.createTextNode(text.slice(cursor))
            );

            textNode.parentNode.replaceChild(
                fragment,
                textNode
            );
        });

        return {
            firstMatch: marks[0] || null,

            cleanup: function () {
                marks.forEach(function (mark) {
                    if (mark.isConnected) {
                        mark.replaceWith(
                            document.createTextNode(mark.textContent)
                        );
                    }
                });

                content.normalize();
            }
        };
    }



    // -------------------------
    // Jump to a searched message
    // -------------------------

    function jumpToSearchedMessage() {
        const params = new URLSearchParams(
            window.location.search
        );

        const messageId = params.get("jump_message_id");
        const keyword = (params.get("jump_query") || "").trim();

        // Only accept numeric message IDs.
        if (!messageId || !/^\d+$/.test(messageId)) {
            return;
        }

        const target = document.getElementById(
            "message-" + messageId
        );

        if (!target) {
            console.warn(
                "Search target is not visible:",
                messageId
            );
            return;
        }

        // Wait until the browser has completed initial
        // layout after rendering the saved AI messages.
        requestAnimationFrame(function () {
            requestAnimationFrame(function () {

                target.scrollIntoView({
                    behavior: "auto",
                    block: "center",
                    inline: "nearest"
                });

                // Highlight the matching message and its keywords.
                target.classList.add("search-jump-target");

                const highlight = highlightJumpKeywords(target, keyword);

                // Scroll to the first matching word when available.
                if (highlight.firstMatch) {
                    highlight.firstMatch.scrollIntoView({
                        behavior: "auto",
                        block: "center",
                        inline: "nearest"
                    });
                }

                setTimeout(function () {
                    highlight.cleanup();
                    target.classList.remove("search-jump-target");
                }, 5000);
            });
        });
    }

    jumpToSearchedMessage();



    // -------------------------
    // Chat form + loading state
    // -------------------------

    const form = document.getElementById("prompt-form");
    const sendButton = document.getElementById("send-button");
    let preparingAttachment = false;
    const loading = document.getElementById("loading");
    const promptInput = document.getElementById("prompt-input");
    const conversationIdInput = document.getElementById("conversation-id");
    
    // Shared per-conversation UI gate. Server ownership and operation locks
    // remain authoritative; this prevents local sends before reconciliation.
    const conversationSendGuards = new Set(conversationIdInput.value ? [conversationIdInput.value] : []);
    window.tarvxConversationSendGuard = Object.freeze({
        blocked: id => conversationSendGuards.has(String(id)),
        update(id, blocked) {
            id = String(id);
            if (!id || conversationSendGuards.has(id) === blocked) return;
            if (blocked) conversationSendGuards.add(id);
            else conversationSendGuards.delete(id);
            document.dispatchEvent(new Event("tarvx-conversation-send-state"));
        }
    });
    function conversationSendBlocked() {
        return window.tarvxConversationSendGuard.blocked(conversationIdInput.value);
    }

    const chat = document.querySelector(".chat");
    // Keep the attachment and textarea first in both visual and keyboard order.
    const composerAttachment = document.getElementById("composer-file-cards");
    promptInput.parentNode.prepend(...[composerAttachment, promptInput].filter(Boolean));
    const csrfToken = chatPageConfig.csrfToken;

    // Manual navigation only: observing layout never initiates a scroll.
    const latestButton = document.getElementById("jump-to-latest");
    const chatToolbar = document.querySelector(".chat-toolbar");
    let latestFrame = 0;
    let latestActivated = false;

    function documentBottom() {
        return Math.max(document.documentElement.scrollHeight, document.body.scrollHeight);
    }

    function updateLatestButton() {
        latestFrame = 0;
        const remaining = Math.max(0, chat.scrollHeight - chat.scrollTop - chat.clientHeight);
        const bounds = chat.getBoundingClientRect();
        const bottom = Math.min(window.innerHeight - 16, form.getBoundingClientRect().top - 12);
        const topLimit = Math.max(16, chatToolbar.getBoundingClientRect().bottom + 12);
        const show = !!chat.querySelector(".message") && remaining > 150 && bottom - 44 >= topLimit;
        latestButton.style.left = (bounds.left + bounds.width / 2) + "px";
        latestButton.style.top = (bottom - 44) + "px";
        if (!show && latestActivated && remaining <= 150) {
            if (document.activeElement === latestButton) promptInput.focus({ preventScroll: true });
            latestActivated = false;
        }
        latestButton.hidden = !show;
    }

    function scheduleLatestButton() {
        if (!latestFrame) latestFrame = requestAnimationFrame(updateLatestButton);
    }

    latestButton.addEventListener("click", function (event) {
        // Restore keyboard focus without opening a touch keyboard on pointer activation.
        latestActivated = event.detail === 0;
        chat.scrollTo({
            top: chat.scrollHeight,
            behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth"
        });
        scheduleLatestButton();
    });
    window.addEventListener("scroll", scheduleLatestButton, { passive: true });
    chat.addEventListener("scroll", scheduleLatestButton, {passive:true});
    window.addEventListener("resize", scheduleLatestButton);
    window.addEventListener("load", scheduleLatestButton);
    const latestResizeObserver = new ResizeObserver(scheduleLatestButton);
    [chat, form, document.querySelector(".chat-main")].forEach(element => latestResizeObserver.observe(element));
    scheduleLatestButton();

    function ensureMessageCopyButton(message) {
        const isAi = message.classList.contains("ai-message");
        let actions = message;
        if (isAi) {
            actions = message.querySelector(":scope > .ai-message-actions");
            if (!actions) {
                actions = document.createElement("div");
                actions.className = "ai-message-actions";
                message.append(actions);
            }
        }
        if (actions.querySelector(":scope > .copy-message-button")) return;
        const button = document.createElement("button");
        button.type = "button";
        button.className = "copy-message-button";
        const label = message.classList.contains("ai-message")
            ? "Copy AI response" : "Copy user message";
        button.setAttribute("aria-label", label);
        button.title = label;
        const icon = document.createElement("span");
        icon.className = "copy-message-icon";
        icon.setAttribute("aria-hidden", "true");
        icon.innerHTML = MESSAGE_COPY_ICON;
        const feedback = document.createElement("span");
        feedback.className = "copy-message-feedback";
        feedback.setAttribute("aria-live", "polite");
        button.append(icon, feedback);
        actions.append(button);
    }

    document.addEventListener("tarvx-effective-history-changed", () => {
        for (const role of ["all", "user", "ai"]) storeSidebarSearch(searchResultsKey + "-" + role);
        updateConversationSearch(true);
    });

    chat.querySelectorAll(".message.user-message, .message.ai-message")
        .forEach(ensureMessageCopyButton);

    // One last successful in-app Copy, shared by messages and code. Never poll the clipboard.
    let copiedControl = null;
    let clipboardBusy = false;
    const copyFailures = new Map();
    function copyLabel(button) {
        return button.matches(".copy-code-button") ? "Copy code" :
            button.closest(".ai-message") ? "Copy AI response" : "Copy user message";
    }
    function copySource(button) {
        if (button.matches(".copy-code-button")) return button.closest(".code-block")?.querySelector("pre code")?.textContent;
        const message = button.closest(".message");
        return message?.classList.contains("ai-message")
            ? originalAiMarkdown.get(message.querySelector(".ai-response"))
            : message?.querySelector(":scope > p")?.textContent;
    }
    function copyStamp(button) {
        return JSON.stringify([button.closest(".message")?.dataset.copyRevision || "", copySource(button)]);
    }
    function copyFeedback(button, state = "") {
        const label = copyLabel(button);
        const text = state === "success" ? "Copied!" : state === "failed" ? "Copy failed" : "";
        const icon = button.querySelector(".copy-message-icon");
        if (icon) icon.innerHTML = state === "success" ? MESSAGE_CHECK_ICON : MESSAGE_COPY_ICON;
        else button.innerHTML = state === "success" ? MESSAGE_CHECK_ICON : state === "failed" ? MESSAGE_COPY_ERROR_ICON : MESSAGE_COPY_ICON;
        const status = button.querySelector(".copy-message-feedback");
        if (status) status.textContent = text;
        button.title = text || label;
        button.setAttribute("aria-label", text ? label + ": " + text : label);
        if (state) button.dataset.copyState = state;
        else delete button.dataset.copyState;
    }
    function invalidateCopyFeedback(message) {
        if (copiedControl && message.contains(copiedControl.button)) {
            copyFeedback(copiedControl.button);
            copiedControl = null;
        }
        for (const [button, timer] of copyFailures) if (message.contains(button)) {
            clearTimeout(timer); copyFailures.delete(button); copyFeedback(button);
        }
    }
    new MutationObserver(() => {
        if (copiedControl && (!copiedControl.button.isConnected || copyStamp(copiedControl.button) !== copiedControl.stamp)) {
            copyFeedback(copiedControl.button); copiedControl = null;
        }
    }).observe(chat, {subtree:true, childList:true, characterData:true, attributes:true, attributeFilter:["data-copy-revision"]});
    chat.addEventListener("click", async event => {
        const button = event.target.closest(".copy-message-button, .copy-code-button");
        if (!button || button.disabled || button.getAttribute("aria-disabled") === "true" || clipboardBusy) return;
        const source = copySource(button), stamp = copyStamp(button);
        if (typeof source !== "string") return;
        clipboardBusy = true;
        clearTimeout(copyFailures.get(button)); copyFailures.delete(button);
        button.setAttribute("aria-disabled", "true");
        button.setAttribute("aria-busy", "true");
        let success = false;
        try { await navigator.clipboard.writeText(source); success = true; }
        catch (_) { /* No raw errors or message contents in logs. */ }
        finally {
            clipboardBusy = false;
            button.removeAttribute("aria-disabled"); button.removeAttribute("aria-busy");
        }
        // Even a detached/changed destination copied successfully: the previous marker
        // can no longer describe the last successful TARVX Copy.
        if (success && copiedControl) {
            copyFeedback(copiedControl.button); copiedControl = null;
        }
        // A response/revision may have changed while clipboard permission was pending.
        if (!button.isConnected || copyStamp(button) !== stamp) return;
        if (success) {
            copiedControl = {button, stamp};
            copyFeedback(button, "success");
        } else {
            if (copiedControl?.button === button) copiedControl = null;
            copyFeedback(button, "failed");
            copyFailures.set(button, setTimeout(() => {
                copyFailures.delete(button);
                if (button.dataset.copyState === "failed") copyFeedback(button);
            }, 1600));
        }
    });

    let isRequestInProgress = false;
    let outcomeUnknown = false;

    // -------------------------
    // Model selection (per conversation)
    // -------------------------

    const modelSelector = document.getElementById("model-selector");
    const modelStatus = document.getElementById("model-status");
    let modelSaving = false;
    const modelCatalog = chatPageConfig.modelCatalog;
    const modelDescription = document.getElementById("model-description");
    const routeDetails = document.getElementById("route-details");
    const routeSummary = document.getElementById("route-summary");
    const composerOrder = document.getElementById("composer-route-order");
    routeDetails.addEventListener("toggle", () => scheduleComposerAlignment());
    const modelInfoToggle = document.getElementById("model-info-toggle");
    modelInfoToggle.addEventListener("click", () => {
        const expanded = modelInfoToggle.getAttribute("aria-expanded") !== "true";
        modelInfoToggle.setAttribute("aria-expanded", String(expanded));
        modelDescription.classList.toggle("is-open", expanded);
    });
    const fallbackLimit = document.getElementById("fallback-max-attempts");
    const fallbackSelectors = [...document.querySelectorAll("[data-fallback-slot]")];
    const fallbackPrimary = document.getElementById("fallback-primary");
    const fallbackModes = [...document.querySelectorAll('[name="fallback-mode-choice"]')];
    const fallbackLimits = [...document.querySelectorAll('[name="fallback-limit-choice"]')];
    const fallbackAdd = document.getElementById("fallback-add-backup");
    let backupCount = 0;
    let routingState = chatPageConfig.globalRouting;
    let routingStale = !routingState?.revision;
    let routingNeedsReload = !routingState?.revision;
    let routingVerification;
    let routingEpoch = 0;
    let routingRetry;
    let routingRetries = 0;
    const routingRetryDelays = [600, 1500, 3000];
    let savedModel = routingState?.primary || "";
    let savedLimit = routingState?.max_attempts || 3;
    fallbackLimit.value = String(savedLimit);
    const fallbackPanel = document.getElementById("fallback-settings");
    const fallbackScroll = document.getElementById("fallback-scroll");
    const fallbackModeSelect = document.getElementById("fallback-mode");
    const fallbackFirst = document.getElementById("fallback-first");
    const fallbackSecond = document.getElementById("fallback-second");
    const fallbackCustomList = document.getElementById("custom-fallback-list");
    const fallbackStatus = document.getElementById("fallback-status");
    const fallbackSaveState = document.getElementById("fallback-save");
    const fallbackSaveLabel = document.getElementById("fallback-save-label");
    const fallbackSavedNotice = document.getElementById("fallback-saved-notice");
    const fallbackOrderPreview = document.getElementById("fallback-order-preview");
    const modelAvailabilityButton = document.getElementById("model-availability-check");
    const modelAvailabilityResults = document.getElementById("model-availability-results");
    const loadingModelStatus = document.getElementById("loading-model-status");
    const automaticBackupOrder = chatPageConfig.automaticBackupOrder; // All nine eligible IDs, for manual selectors.
    let savedFallbackMode = chatPageConfig.fallbackMode;
    let savedBackups = chatPageConfig.fallbackModels;
    let fallbackSaving = false;
    let fallbackDirty = false;
    let fallbackSaveError = "";
    let pendingFallbackSave, fallbackSavedNoticeTimer;
    let keySettingsRevision = chatPageConfig.keySettingsRevision;
    let quotaAvailability = {};
    let quotaTimer;
    let availabilitySequence = 0;

    function quotaNotice(entry) {
        if (!entry) return "";
        if (!entry.reset_at || entry.reason === "shared_busy") return entry.message;
        const reset = new Date(entry.reset_at);
        return entry.message + (Number.isFinite(reset.getTime()) ? " Try again after " + reset.toLocaleString() + "." : "");
    }

    function showQuotaAvailability(data) {
        quotaAvailability = data.availability || {};
        clearTimeout(quotaTimer);
        const waits = Object.values(quotaAvailability).filter(Boolean).map(entry => {
            if (entry.reason === "shared_busy" || entry.reason === "quota_unavailable") return 5000;
            return entry.reset_at ? Date.parse(entry.reset_at) - Date.now() : Infinity;
        });
        const nextRefresh = Math.min(...waits);
        if (Number.isFinite(nextRefresh)) {
            quotaTimer = setTimeout(refreshQuotaAvailability, Math.max(1500, Math.min(2147483647, nextRefresh + 250)));
        }
        updateFallbackDirty();
    }

    async function refreshQuotaAvailability() {
        const sequence = ++availabilitySequence;
        try {
            const response = await fetch("/models/availability?quota_only=1", {
                cache: "no-store", signal: AbortSignal.timeout(10000)
            });
            const data = await response.json();
            if (sequence === availabilitySequence && response.ok && data.revision === keySettingsRevision) {
                showQuotaAvailability(data);
            }
        } catch (_) { /* Dispatch uses its own authoritative admission. */ }
    }

    document.addEventListener("tarvx-generation-settled", refreshQuotaAvailability);

    function quotaSelectionMessage() {
        const order = effectiveOrder();
        if (order.length && order.every(id => quotaAvailability[id])) return quotaNotice(quotaAvailability[order[0]]);
        return "";
    }

    function decorateModelChoices(select) {
        [...select.options].forEach(option => {
            const info = quotaAvailability[option.value];
            const base = modelCatalog[option.value]?.label;
            if (base) option.textContent = base + (info ? " — Unavailable" : "");
            if (info) option.disabled = true;
            option.title = quotaNotice(info);
        });
    }

    function modelName(modelId) { return modelCatalog[modelId]?.label || modelId || "Choose a model"; }
    function isNonGeminiModel(id = modelSelector.value) { return ["groq", "openrouter"].includes(modelCatalog[id]?.provider); }
    function providerName(id = modelSelector.value) { return modelCatalog[id]?.provider === "openrouter" ? "OpenRouter" : modelCatalog[id]?.provider === "groq" ? "Groq" : "Gemini"; }
    function sourceName(id) { if (!automaticBackupOrder.includes(id)) return "unavailable — review"; return chatPageConfig.providerSources?.[modelCatalog[id]?.provider || "gemini"] === "personal" ? "My Key" : "TARVX Key"; }
    function displayedBackups() { return fallbackSelectors.slice(0, backupCount).map(select => select.value); }
    function effectiveOrder() {
        const primary = fallbackPrimary.value;
        if (!primary) return [];
        const mode = fallbackModeSelect.value;
        if (mode === "off") return [primary];
        const backups = mode === "auto" ? (routingState?.automatic_backups || []) : displayedBackups();
        const candidates = backups.filter(id => id !== primary && automaticBackupOrder.includes(id));
        return [primary, ...candidates].slice(0, Number(fallbackLimit.value));
    }
    function providerUnavailable() {
        const order = effectiveOrder();
        return routingStale || !order.length || order.some(id => !automaticBackupOrder.includes(id));
    }
    function regenerationPlanReason(lifetimeProtocol) {
        if (fallbackDirty || fallbackSaving || modelSaving) return "Save and review global settings before regenerating or resending.";
        if (providerUnavailable()) return "Reload and review eligible global recipients in Tools.";
        if (quotaSelectionMessage()) return quotaSelectionMessage();
        if (lifetimeProtocol !== 1 && (effectiveOrder().some(isNonGeminiModel) ||
            (fallbackModeSelect.value !== "off" && Number(fallbackLimit.value) > 3))) {
            return "Regeneration is currently unavailable for the selected models or fallback settings.";
        }
        return "";
    }
    function planSignature() {
        return JSON.stringify([keySettingsRevision, routingState?.revision, Number(fallbackLimit.value), ...effectiveOrder()]);
    }
    function currentFallbackConfig() {
        const mode = fallbackModeSelect.value;
        const backups = mode === "custom" ? displayedBackups() : [];
        const primary = fallbackPrimary.value;
        if (![3, 6].includes(Number(fallbackLimit.value))) throw Error("Choose 3 or 6 maximum attempts.");
        if (!modelCatalog[primary]) throw Error("Choose a supported primary.");
        if (mode === "custom" && backups.some(id => !id)) throw Error("Choose each displayed backup or remove its row.");
        if (mode === "custom" && backups.length > Number(fallbackLimit.value) - 1) throw Error("Remove extra backups explicitly before saving 3 attempts, or keep 6.");
        if (new Set(backups).size !== backups.length) throw Error("Choose distinct backup models.");
        const order = effectiveOrder();
        if (order.some(id => !automaticBackupOrder.includes(id))) throw Error("A selected model is disabled or unavailable. Review My API Keys and the route.");
        if (mode !== "auto") {
            const previous = [routingState?.primary, ...(routingState?.backups || [])];
            const newlyChosen = order.find(id => quotaAvailability[id] &&
                (!previous.includes(id) || (id === primary && id !== routingState?.primary)));
            if (newlyChosen) throw Error(quotaNotice(quotaAvailability[newlyChosen]));
        }
        return {primary, mode, backups};
    }
    function syncComposer() {
        const current = routingState?.primary || "";
        if (![...modelSelector.options].some(option => option.value === current)) {
            const option = new Option(current ? "Unavailable saved primary — review Tools" : "Select an available model", current);
            option.disabled = true;
            modelSelector.add(option);
        }
        modelSelector.value = current;
        savedModel = current;
        showModelDescription();
    }
    function providerDisclosure(order) {
        return (new Set(order.map(providerName)).size > 1 ? "Cross-provider sharing. " : "") +
            "Prompts and chat context may go to the listed models in order." +
            (order.some(id => modelCatalog[id]?.provider === "openrouter")
                ? " OpenRouter upstream policies apply, including NVIDIA logging. Avoid confidential or personal data." : "");
    }
    function renderComposerRecipients() {
        const order = effectiveOrder();
        const invalid = !order.length || order.some(id => !automaticBackupOrder.includes(id)) || new Set(order).size !== order.length;
        const showSavedPlan = !routingStale && !fallbackDirty && !invalid;
        const attached = Boolean(window.tarvxWorkspace?.selection());
        const savedRoute = chatPageConfig.globalRouting;
        const savedOrder = savedRoute?.order;
        const fileOrder = Array.isArray(savedOrder) && savedOrder.every(id => modelCatalog[id]) ? savedOrder : [];
        const displayed = attached ? fileOrder : showSavedPlan ? order : [];
        const upstream = displayed.some(id => modelCatalog[id]?.provider === "openrouter");
        routeSummary.textContent = routingStale ? "Review global settings" : fallbackDirty ? "Unsaved route — review Tools" :
            invalid ? "Review selected route" : order.length + " model recipient" + (order.length === 1 ? "" : "s");
        composerOrder.replaceChildren(...displayed.map(id => {
            const item = document.createElement("li");
            const provider = modelCatalog[id].provider || "gemini";
            const savedSource = savedRoute?.sources?.[provider];
            const source = attached && !showSavedPlan && ["app", "personal"].includes(savedSource)
                ? savedSource === "personal" ? "My Key" : "TARVX Key"
                : sourceName(id);
            item.textContent = modelName(id) + " (" + (attached ? providerName(id) + " · " : "") + source + ")";
            return item;
        }));

        document.getElementById("provider-note").textContent = showSavedPlan && displayed.length
            ? providerDisclosure(displayed) + " Provider policies and key quotas apply." : "";
        document.getElementById("fallback-provider-summary").textContent = providerDisclosure(order);

        document.getElementById("attachment-sharing-summary").hidden = !attached;
        const disclosure = document.getElementById("attachment-sharing-details");
        disclosure.hidden = !attached;
        disclosure.textContent = !attached ? "" : !displayed.length
            ? "File sharing is paused until the recipient plan is verified."
            : (showSavedPlan ? "Only your next manual Send may share extracted file text with the listed recipients, in order."
                : "Last known saved recipients shown. File sharing is paused until the plan is verified.") +
                (upstream && !showSavedPlan ? " OpenRouter upstream policies apply, including NVIDIA logging." : "");
    }
    function providerControls() {
        renderComposerRecipients();
        const busy = isRequestInProgress || modelSaving || fallbackSaving || Boolean(window.tarvxAutomationActive);
        [fallbackModeSelect, fallbackPrimary, ...fallbackModes, ...fallbackLimits, ...fallbackSelectors, fallbackLimit].forEach(control => { control.disabled = busy; });
        fallbackPanel.querySelectorAll("[data-backup-handle], [data-backup-remove]").forEach(button => {
            button.disabled = busy || routingStale || (button.hasAttribute("data-backup-handle") && backupCount < 2);
        });
        if (backupDrag && (busy || routingStale)) cancelBackupDrag();
        fallbackAdd.disabled = busy || backupCount >= Number(fallbackLimit.value) - 1 || displayedBackups().some(id => !id);
        let invalidConfig = false;
        try { currentFallbackConfig(); } catch (_) { invalidConfig = true; }
        renderFallbackSave(busy, invalidConfig);
        document.dispatchEvent(new Event("tarvx-provider-changed"));
    }
    function renderFallbackSave(busy, invalid) {
        const state = fallbackSaving ? "saving" : fallbackSaveError ? "error" : routingStale ? "stale" : invalid ? "invalid" : busy ? "locked" : fallbackDirty ? "dirty" : "saved";
        const labels = {saving:"Saving…", error:"Save not confirmed", stale:"Reload & review", invalid:"Review settings", locked:"Settings locked", dirty:"Auto-saves on close", saved:"Model settings saved"};
        fallbackSaveState.dataset.state = state;
        fallbackSaveLabel.textContent = labels[state];
        fallbackSaveState.setAttribute("aria-busy", String(state === "saving"));
    }
    function showModelDescription() {
        const info = modelCatalog[modelSelector.value];
        modelDescription.textContent = info ? info.description + " · " + info.speed + " · " + info.strength + " · " + info.cost : "Select an available model or review My API Keys.";
    }
    function setFallbackControls() {
        const mode = fallbackModeSelect.value;
        fallbackModes.forEach(input => { input.checked = input.value === mode; });
        fallbackLimits.forEach(input => { input.checked = input.value === fallbackLimit.value; });
        fallbackCustomList.hidden = mode !== "custom";
        document.getElementById("fallback-limit-control").hidden = mode === "off";
        document.getElementById("fallback-mode-help").textContent = mode === "auto"
            ? "Keeps your saved primary first, then eligible Groq and OpenRouter backups in priority order. Gemini is never an automatic backup."
            : mode === "custom" ? "Uses your backup order. Unavailable or duplicate models are skipped." : "Only the primary model receives the prompt.";
        fallbackSelectors.forEach((select, index) => {
            select.closest("[data-backup-row]").hidden = index >= backupCount;
            [...select.options].forEach(option => {
                option.disabled = Boolean(option.value && (!automaticBackupOrder.includes(option.value) || (option.value === fallbackPrimary.value && option.value !== select.value) || fallbackSelectors.slice(0, backupCount).some(other => other !== select && other.value === option.value)));
            });
        });
        [...fallbackPrimary.options].forEach(option => { option.disabled = !automaticBackupOrder.includes(option.value); });
        [...modelSelector.options].forEach(option => { option.disabled = !automaticBackupOrder.includes(option.value); });
        [modelSelector, fallbackPrimary, ...fallbackSelectors].forEach(decorateModelChoices);
        const unavailableList = document.getElementById("quota-availability-list");
        unavailableList.replaceChildren(...automaticBackupOrder.filter(id => quotaAvailability[id]).map(id => {
            const item = document.createElement("li");
            item.textContent = modelName(id) + " — " + quotaNotice(quotaAvailability[id]);
            return item;
        }));
        document.getElementById("quota-availability-help").hidden = !unavailableList.children.length;
        const order = effectiveOrder();
        const quotaBlocked = order.filter(id => quotaAvailability[id]).length;
        document.getElementById("fallback-preview-count").textContent = order.length + " model recipient" +
            (order.length === 1 ? "" : "s") + (quotaBlocked ? " · " + quotaBlocked + " quota-blocked" : "");
        fallbackOrderPreview.replaceChildren(...order.map((id, index) => {
            const row = document.createElement("li");
            const name = document.createElement("strong");
            name.textContent = modelName(id);
            const details = document.createElement("small");
            const position = index ? "Backup " + index : "Primary";
            details.textContent = position + " · " + sourceName(id);
            row.append(name, details);
            return row;
        }));
    }
    function warnBeforeLosingModelEdits(event) { event.preventDefault(); event.returnValue = true; }
    function editorHasChanges() {
        const mode = fallbackModeSelect.value;
        return Number(fallbackLimit.value) !== savedLimit || mode !== savedFallbackMode ||
            fallbackPrimary.value !== routingState?.primary ||
            (mode === "custom" && JSON.stringify(displayedBackups()) !== JSON.stringify(savedBackups));
    }
    function modelSettingsBlockReason(ignoreQuota = false) {
        if (fallbackSaving || modelSaving) return "Saving model settings…";
        if (routingStale) {
            if (routingNeedsReload) return "Saved model settings changed. Reload settings to review the route.";
            return routingRetries >= routingRetryDelays.length && !routingVerification
                ? "Could not verify saved model settings. Your draft is kept."
                : "Checking saved model settings. Your draft is kept.";
        }
        if (editorHasChanges()) return "Close Tools to save model changes before sending.";
        if (providerUnavailable()) return "The selected model is unavailable. Choose another model or review My API Keys.";
        if (fallbackDirty) return "The saved route could not be verified.";
        return ""; // Quota display is advisory; server admits generation, not database-only actions.
    }

    const composerModelGate = document.getElementById("composer-model-gate");
    const composerModelReason = document.getElementById("composer-model-gate-reason");
    document.getElementById("composer-model-gate-review").addEventListener("click", revealOpenFallbackPanel);
    function updateModelBlockFeedback() {
        const reason = modelSettingsBlockReason();
        if (composerModelReason.textContent !== reason) composerModelReason.textContent = reason;
        composerModelGate.hidden = !reason;
    }

    function updateFallbackDirty() {
        const mode = fallbackModeSelect.value;
        let error = null;
        try { currentFallbackConfig(); } catch (failure) { error = failure.message; }
        fallbackDirty = routingStale || Boolean(error) || editorHasChanges();
        window.removeEventListener("beforeunload", warnBeforeLosingModelEdits);
        if (editorHasChanges() || pendingFallbackSave) window.addEventListener("beforeunload", warnBeforeLosingModelEdits);
        setFallbackControls();
        fallbackStatus.textContent = fallbackSaving ? "" : routingStale ? modelSettingsBlockReason()
            : error || (fallbackDirty ? "Listed providers may receive prompts and chat context." : "");
        if (fallbackSaveError) fallbackStatus.textContent = fallbackSaveError;
        providerControls();
        updateManualSendButton();
        modelSelector.disabled = isRequestInProgress || modelSaving || fallbackSaving || Boolean(window.tarvxAutomationActive);
        updateModelBlockFeedback();
        window.tarvxWorkspace?.renderAttachment();
    }
    function applySavedFallback(mode, backups) {
        savedFallbackMode = mode;
        savedBackups = Array.isArray(backups) ? [...backups] : [];
        fallbackModeSelect.value = mode;
        [fallbackPrimary, ...fallbackSelectors].forEach((select, index) => {
            const id = index === 0 ? routingState?.primary : savedBackups[index - 1];
            if (id && ![...select.options].some(option => option.value === id)) {
                const option = new Option("Unavailable saved model — review", id);
                option.disabled = true;
                select.add(option);
            }
        });
        fallbackPrimary.value = routingState?.primary || "";
        backupCount = savedBackups.length;
        fallbackSelectors.forEach((select, index) => { select.value = savedBackups[index] || ""; });
        syncComposer();
        updateFallbackDirty();
    }
    function editorChanged() {
        cancelBackupDrag();
        if (!routingStale) fallbackSaveError = "";
        updateFallbackDirty();
        document.dispatchEvent(new Event("tarvx-routing-editor-changed"));
    }
    function correctBackupAfterPrimarySwitch() { editorChanged(); }
    function setFallbackPanelOpen(open) {
        if (open) { window.tarvxTools?.open("fallback-settings"); fallbackPanel.open = true; }
        else fallbackPanel.open = false;
    }
    document.addEventListener("tarvx-key-settings-changed", async event => {
        const state = event.detail;
        keySettingsRevision = chatPageConfig.keySettingsRevision = state.revision;
        chatPageConfig.providerSources = Object.fromEntries(Object.entries(state.providers).map(([p, row]) => [p, row.mode]));
        automaticBackupOrder.splice(0, automaticBackupOrder.length, ...state.eligible);
        [modelSelector, fallbackPrimary, ...fallbackSelectors].forEach(select => {
            const current = select.value;
            [...select.options].forEach(option => { if (option.value) option.remove(); });
            if (current && !state.eligible.includes(current)) { const option = new Option("Unavailable saved model — review", current); option.disabled = true; select.add(option); }
            state.eligible.forEach(id => select.add(new Option(modelName(id), id)));
            select.value = current;
        });
        markRoutingStale();
        void verifySavedRouting(true);
    });

    // Position the WHOLE composer, not just the settings panel, so the
    // textarea and Send button remain visible with some space underneath.
    function alignComposer({ instant = false, tallAlign = "bottom" } = {}) {
        if (!form.isConnected) {
            return;
        }

        if (!chat.querySelector(".empty-state")) return;
        const bounds = form.getBoundingClientRect();
        const toolbar = document.querySelector(".chat-toolbar");
        const topGap = Math.max(
            16,
            (toolbar ? toolbar.getBoundingClientRect().bottom : 0) + 12
        );
        const bottomGap = 24;
        const visibleBottom = window.innerHeight - bottomGap;
        const fitsScreen = bounds.height <= visibleBottom - topGap;

        // If a very tall custom panel cannot fit, prefer its top while
        // opening it; otherwise keep the prompt and Send button visible.
        const distance = !fitsScreen && tallAlign === "top"
            ? bounds.top - topGap
            : bounds.bottom - visibleBottom;

        if (Math.abs(distance) > 2) {
            const reducedMotion = window.matchMedia(
                "(prefers-reduced-motion: reduce)"
            ).matches;
            window.scrollBy({
                top: distance,
                behavior: instant || reducedMotion ? "auto" : "smooth"
            });
        }
    }

    function scheduleComposerAlignment(options = {}) {
        // Measure only AFTER the expanded panel/results have affected layout.
        requestAnimationFrame(function () {
            requestAnimationFrame(function () {
                alignComposer(options);
            });
        });
    }

    function focusFallbackMode() { fallbackModes.find(input => input.checked)?.focus({preventScroll:true}); }
    function revealOpenFallbackPanel() { setFallbackPanelOpen(true); focusFallbackMode(); }

    function matchesFallbackRoute(route, expected, revision = expected.revision) {
        const order = expected.confirmed_models ?? expected.order;
        return route.revision === revision && route.key_revision === expected.key_revision &&
            route.primary === expected.primary && route.mode === expected.mode && route.max_attempts === expected.max_attempts &&
            JSON.stringify(route.backups) === JSON.stringify(expected.backups) &&
            JSON.stringify(route.order) === JSON.stringify(order) && route.effective_primary === (order?.[0] ?? null);
    }

    async function readSavedFallback() {
        const response = await fetch("/models/settings", {
            cache:"no-store", redirect:"error", signal:AbortSignal.timeout(8000)
        });
        const saved = await response.json();
        if (!response.ok || !Number.isSafeInteger(saved.revision) || saved.revision < routingState?.revision ||
            saved.key_revision !== keySettingsRevision || !["off", "auto", "custom"].includes(saved.mode) ||
            ![3, 6].includes(saved.max_attempts) || !modelCatalog[saved.primary] ||
            !Array.isArray(saved.backups) || !Array.isArray(saved.order) ||
            saved.backups.some(id => !modelCatalog[id]) || saved.order.some(id => !modelCatalog[id]) ||
            !saved.automatic_orders || typeof saved.automatic_orders !== "object") {
            throw Error("Saved model settings could not be verified. Reload Tools settings before trying again.");
        }
        const order = saved.mode === "auto" ? saved.automatic_orders[saved.max_attempts] :
            [saved.primary, ...(saved.mode === "custom" ? saved.backups.filter(id => id !== saved.primary && saved.eligible.includes(id)) : [])]
                .filter(id => saved.eligible.includes(id));
        if (!Array.isArray(order) || JSON.stringify(order) !== JSON.stringify(saved.order) ||
            new Set(order).size !== order.length) throw Error("Saved recipient order could not be verified.");
        return saved;
    }

    function useSavedFallback(saved) {
        routingState = chatPageConfig.globalRouting = saved;
        savedLimit = saved.max_attempts;
        chatPageConfig.fallbackMode = saved.mode;
        chatPageConfig.fallbackModels = saved.backups;
        chatPageConfig.globalRoutingError = null;
        routingStale = routingNeedsReload = false;
        fallbackSaveError = "";
        pendingFallbackSave = undefined;
        refreshQuotaAvailability();
    }

    function confirmFallbackSave(saved) {
        useSavedFallback(saved);
        applySavedFallback(saved.mode, saved.backups);
        try { localStorage.setItem("tarvx-routing-revision:" + chatPageConfig.userId, String(saved.revision)); } catch (_) {}
        document.dispatchEvent(new Event("tarvx-routing-settings-changed"));
        clearTimeout(fallbackSavedNoticeTimer);
        fallbackSavedNotice.textContent = "Model settings saved.";
        fallbackSavedNoticeTimer = setTimeout(() => { fallbackSavedNotice.textContent = ""; }, 3500);
    }

    async function saveFallbackSettings() {
        if (isRequestInProgress || modelSaving || fallbackSaving || window.tarvxAutomationActive) {
            fallbackSaveError = "Wait for the current model operation to finish.";
            return "failed";
        }
        if (!editorHasChanges() && !pendingFallbackSave) return "saved";
        fallbackSaveError = "";
        fallbackSaving = true;
        updateFallbackDirty();
        try {
            const config = currentFallbackConfig(), order = effectiveOrder();
            const payload = {primary:config.primary, mode:config.mode, backups:config.backups, max_attempts:Number(fallbackLimit.value),
                revision:routingState.revision, key_revision:keySettingsRevision, confirmed_models:order};
            if (routingStale || pendingFallbackSave) {
                const saved = await readSavedFallback();
                if (pendingFallbackSave &&
                    matchesFallbackRoute(saved, pendingFallbackSave, pendingFallbackSave.revision + 1) &&
                    matchesFallbackRoute(saved, payload, payload.revision + 1)) {
                    confirmFallbackSave(saved);
                    return "saved";
                }
                if (!matchesFallbackRoute(saved, {...routingState, key_revision:keySettingsRevision}))
                    throw Error("Model settings changed in another tab. Discard these edits or keep them open to review.");
                routingStale = false;
                pendingFallbackSave = undefined;
                if (!editorHasChanges()) return "saved";
            }

            pendingFallbackSave = payload;
            const response = await fetch("/models/settings", {
                method:"POST", cache:"no-store", redirect:"error", signal:AbortSignal.timeout(12000),
                headers:{"Content-Type":"application/json", "X-CSRF-Token":csrfToken}, body:JSON.stringify(payload)
            });
            const saved = await response.json();
            if (!response.ok) throw Error(saved.error || "Model settings save was not confirmed.");
            if (!matchesFallbackRoute(saved, payload, payload.revision + 1) || saved.key_revision !== keySettingsRevision)
                throw Error("Saved model settings could not be verified.");
            confirmFallbackSave(saved);
            return "saved";
        } catch (error) {
            fallbackSaveError = error instanceof TypeError || error instanceof SyntaxError || error.name === "TimeoutError"
                ? "Could not confirm the model settings save. Retry will check saved settings first." : error.message;
            if (pendingFallbackSave) routingStale = true;
            return "failed";
        } finally {
            fallbackSaving = false;
            updateFallbackDirty();
        }
    }

    async function discardModelChanges() {
        if (fallbackSaving || modelSaving || (!editorHasChanges() && !pendingFallbackSave)) return false;
        fallbackSaving = true;
        updateFallbackDirty();
        try {
            if (routingStale || pendingFallbackSave) {
                const saved = await readSavedFallback();
                const changed = !matchesFallbackRoute(saved, routingState);
                useSavedFallback(saved);
                if (changed) document.dispatchEvent(new Event("tarvx-routing-settings-changed"));
            }
            fallbackSaveError = "";
            fallbackLimit.value = String(savedLimit);
            applySavedFallback(routingState.mode, routingState.backups);
            return true;
        } catch (_) {
            fallbackSaveError = "Saved model settings could not be verified. Your edits are preserved.";
            routingStale = true;
            return false;
        } finally {
            fallbackSaving = false;
            updateFallbackDirty();
        }
    }

    window.tarvxToolsModels = Object.freeze({
        state: () => ({
            dirty: editorHasChanges(),
            error: fallbackSaveError,
            pending: Boolean(pendingFallbackSave),
            saving: fallbackSaving || modelSaving
        }),
        save: saveFallbackSettings,
        discard: discardModelChanges,
        retryEligible: () => !modelSettingsBlockReason(true) && Array.isArray(routingState?.order) &&
            routingState.order.length > 0 && routingState.order.every(id =>
                automaticBackupOrder.includes(id) && modelCatalog[id] && (modelCatalog[id].provider || "gemini") === "gemini")
    });

    fallbackModes.forEach(input => input.addEventListener("change", () => {
        if (!input.checked) return;
        fallbackModeSelect.value = input.value; editorChanged();
    }));
    fallbackLimits.forEach(input => input.addEventListener("change", () => {
        if (!input.checked) return;
        fallbackLimit.value = input.value;
        editorChanged();
    }));
    [fallbackModeSelect, fallbackPrimary, ...fallbackSelectors, fallbackLimit].forEach(control => control.addEventListener("change", editorChanged));
    fallbackAdd.addEventListener("click", () => {
        if (fallbackAdd.disabled || backupCount >= 5) return;
        backupCount++; editorChanged(); fallbackSelectors[backupCount - 1].focus();
    });
    fallbackPanel.querySelectorAll("[data-backup-remove]").forEach(button => button.addEventListener("click", () => {
        if (button.disabled) return;
        cancelBackupDrag();
        const values = displayedBackups(), index = Number(button.dataset.backupRemove);
        values.splice(index, 1); backupCount = values.length;
        assignBackupValues(values);
        editorChanged(); (backupCount ? fallbackSelectors[Math.min(index, backupCount - 1)] : fallbackAdd).focus();
    }));
    // One staged-values operation for pointer, touch and keyboard; never saves.
    let backupDrag = null;
    const reorderStatus = document.getElementById("fallback-reorder-status");
    const dragHandles = [...fallbackPanel.querySelectorAll("[data-backup-handle]")];
    function backupMutationLocked() {
        return document.hidden || !fallbackPanel.open || isRequestInProgress || modelSaving || fallbackSaving || routingStale ||
            Boolean(window.tarvxAutomationActive) || fallbackModeSelect.value !== "custom" ||
            Boolean(document.querySelector("dialog[open]:not(#tools-window)")) || Boolean(fallbackPanel.closest("[hidden]"));
    }
    function backupSnapshot() {
        return JSON.stringify([displayedBackups(), fallbackPrimary.value, fallbackLimit.value, fallbackModeSelect.value, routingState?.revision, keySettingsRevision]);
    }
    function assignBackupValues(values) {
        fallbackSelectors.forEach((select, index) => {
            const value = values[index] || "";
            // An unavailable saved ID may originally exist only in its old slot.
            // Preserve it visibly when moving/removing earlier rows; never reset it silently.
            [...select.options].filter(option => option.value && !automaticBackupOrder.includes(option.value) && option.value !== value).forEach(option => option.remove());
            if (value && ![...select.options].some(option => option.value === value)) {
                const option = new Option(modelName(value) + " — unavailable; review", value);
                option.disabled = true; select.add(option);
            }
            select.value = value;
        });
    }
    function moveBackup(from, to) {
        if (backupMutationLocked() || from === to || from < 0 || to < 0 || from >= backupCount || to >= backupCount) return;
        const values = displayedBackups();
        const model = values.splice(from, 1)[0]; values.splice(to, 0, model);
        assignBackupValues(values);
        editorChanged();
        dragHandles[to].focus({preventScroll:true});
        reorderStatus.textContent = "Backup " + (from + 1) + " moved to Backup " + (to + 1) + ". Unsaved; Save global settings to keep this order.";
    }
    function cancelBackupDrag() {
        const drag = backupDrag;
        if (!drag) return;
        backupDrag = null;
        clearTimeout(drag.armTimer); cancelAnimationFrame(drag.frame);
        fallbackPanel.querySelectorAll("[data-backup-row]").forEach(row => row.classList.remove("drag-ready", "is-dragging", "drop-before", "drop-after"));
        try { if (drag.handle.hasPointerCapture(drag.id)) drag.handle.releasePointerCapture(drag.id); } catch (_) {}
        if (drag.active || (drag.touch && drag.armed)) reorderStatus.textContent = "Order unchanged; no settings were saved.";
    }
    function dragTarget(drag) {
        let to = drag.from, distance = Infinity;
        fallbackSelectors.slice(0, backupCount).forEach((select, index) => {
            const row = select.closest("[data-backup-row]"), bounds = row.getBoundingClientRect();
            const next = Math.abs(drag.y - (bounds.top + bounds.bottom) / 2);
            if (next < distance) { distance = next; to = index; }
            row.classList.remove("drop-before", "drop-after");
        });
        if (to !== drag.from) fallbackSelectors[to].closest("[data-backup-row]").classList.add(to < drag.from ? "drop-before" : "drop-after");
        if (to !== drag.to) reorderStatus.textContent = "Release at Backup " + (to + 1) + ". Changes remain unsaved.";
        drag.to = to;
    }
    function dragScroll(drag) {
        if (backupDrag !== drag || !drag.active) return;
        if (document.hidden || backupMutationLocked() || backupSnapshot() !== drag.snapshot) { cancelBackupDrag(); return; }
        const bounds = fallbackScroll.getBoundingClientRect();
        const amount = drag.y < bounds.top + 28 ? -8 : drag.y > bounds.bottom - 28 ? 8 : 0;
        if (amount) { fallbackScroll.scrollTop += amount; dragTarget(drag); }
        drag.frame = requestAnimationFrame(() => dragScroll(drag));
    }
    dragHandles.forEach(handle => {
        handle.addEventListener("keydown", event => {
            if (event.key === "Escape") { cancelBackupDrag(); return; }
            if (!event.altKey || event.ctrlKey || event.metaKey || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
            event.preventDefault(); event.stopPropagation();
            if (handle.disabled) return;
            const from = Number(handle.dataset.backupHandle);
            moveBackup(from, from + (event.key === "ArrowUp" ? -1 : 1));
        });
        handle.addEventListener("contextmenu", event => event.preventDefault());
        handle.addEventListener("pointerdown", event => {
            if (handle.disabled || event.button !== 0 || event.isPrimary === false || backupMutationLocked()) return;
            cancelBackupDrag();
            const from = Number(handle.dataset.backupHandle);
            const drag = backupDrag = {id:event.pointerId, handle, from, to:from, x:event.clientX, y:event.clientY,
                startX:event.clientX, startY:event.clientY, lastY:event.clientY, snapshot:backupSnapshot(),
                touch:event.pointerType === "touch", armed:event.pointerType !== "touch", active:false, scrolling:false};
            // Only this small handle suppresses native touch panning. An early move
            // pans the drawer instead; holding first explicitly arms a touch drag.
            if (drag.touch) drag.armTimer = setTimeout(() => {
                if (backupDrag !== drag || drag.scrolling || backupMutationLocked()) return;
                drag.armed = true; handle.closest("[data-backup-row]").classList.add("drag-ready");
                reorderStatus.textContent = "Ready to reorder. Move, then release at a backup position.";
            }, 220);
            try { handle.setPointerCapture(event.pointerId); } catch (_) { /* Synthetic events have no native capture. */ }
        });
        handle.addEventListener("pointermove", event => {
            const drag = backupDrag;
            if (!drag || drag.id !== event.pointerId) return;
            if (backupMutationLocked() || drag.snapshot !== backupSnapshot()) { cancelBackupDrag(); return; }
            const delta = event.clientY - drag.lastY;
            drag.x = event.clientX; drag.y = event.clientY; drag.lastY = event.clientY;
            const moved = Math.hypot(drag.x - drag.startX, drag.y - drag.startY) >= 8;
            if (drag.touch && moved && !drag.armed) { drag.scrolling = true; clearTimeout(drag.armTimer); }
            if (drag.scrolling) { fallbackScroll.scrollTop -= delta; event.preventDefault(); return; }
            if (!drag.armed || !moved) return;
            event.preventDefault();
            if (!drag.active) { drag.active = true; handle.closest("[data-backup-row]").classList.add("is-dragging"); dragScroll(drag); }
            dragTarget(drag);
        }, {passive:false});
        handle.addEventListener("pointerup", event => {
            const drag = backupDrag;
            if (!drag || drag.id !== event.pointerId) return;
            const bounds = fallbackScroll.getBoundingClientRect();
            const commit = drag.active && !document.hidden && !backupMutationLocked() && drag.snapshot === backupSnapshot() &&
                event.clientX >= bounds.left && event.clientX <= bounds.right && event.clientY >= bounds.top && event.clientY <= bounds.bottom;
            if (commit) { drag.y = event.clientY; dragTarget(drag); }
            const from = drag.from, to = drag.to;
            cancelBackupDrag();
            if (commit) moveBackup(from, to);
        });
        ["pointercancel", "lostpointercapture"].forEach(type => handle.addEventListener(type, cancelBackupDrag));
    });
    document.addEventListener("visibilitychange", () => { if (document.hidden) cancelBackupDrag(); });
    window.addEventListener("blur", cancelBackupDrag);
    window.addEventListener("pagehide", cancelBackupDrag);
    new MutationObserver(() => { if (backupDrag && (fallbackPanel.closest("[hidden]") || !fallbackPanel.open)) cancelBackupDrag(); })
        .observe(document.getElementById("tools-sidebar"), {attributes:true, subtree:true, attributeFilter:["hidden", "open"]});
    document.getElementById("global-routing-reload").addEventListener("click", async () => {
        if (isRequestInProgress || preparingAttachment || modelSaving || fallbackSaving || window.tarvxAutomationActive) return;
        if (editorHasChanges() && !await window.tarvxConfirm({title:"Discard unsaved model settings?", message:"Reload saved global settings. Your message draft stays unchanged.", confirmLabel:"Reload settings"})) return;
        fallbackSaving = true;
        updateFallbackDirty();
        try {
            if (chatPageConfig.keySettingsInstalled) {
                await window.tarvxKeySettings?.verify(keySettingsRevision).catch(() => {});
            }
            const saved = await readSavedFallback();
            useSavedFallback(saved);
            fallbackLimit.value = String(savedLimit);
            applySavedFallback(saved.mode, saved.backups);
            document.dispatchEvent(new Event("tarvx-routing-settings-changed"));
        } catch (error) {
            markRoutingStale(true);
            fallbackSaveError = error.message;
        } finally {
            fallbackSaving = false;
            updateFallbackDirty();
        }
    });
    function markRoutingStale(needsReload = false) {
        routingStale = true;
        routingNeedsReload = needsReload;
        updateFallbackDirty();
        document.dispatchEvent(new Event("tarvx-routing-settings-changed"));
    }
    function verifySavedRouting(restart = false) {
        if (restart) routingRetries = 0;
        clearTimeout(routingRetry);
        const route = routingState, keyRevision = keySettingsRevision, epoch = routingEpoch;
        if (routingVerification && routingVerification.route === route && routingVerification.keyRevision === keyRevision &&
            routingVerification.epoch === epoch) return routingVerification.promise;
        const check = {route, keyRevision, epoch};
        const currentCheck = () => routingVerification === check && route === routingState &&
            keyRevision === keySettingsRevision && epoch === routingEpoch;
        routingVerification = check;
        check.promise = (async () => {
            try {
                const response = await fetch("/models/settings", {cache:"no-store", signal:AbortSignal.timeout(6000)});
                if (!response.ok) throw Error();
                const data = await response.json();
                if (!currentCheck()) return false;
                const sameSettings = route?.revision && ["revision", "primary", "mode", "max_attempts", "backups"]
                    .every(field => JSON.stringify(data[field]) === JSON.stringify(route[field]));
                const sameOrder = JSON.stringify(data.order) === JSON.stringify(route?.order);
                if (!sameSettings || data.key_revision !== keyRevision || (!sameOrder && route.key_revision === keyRevision)) {
                    markRoutingStale(true);
                    return false;
                }
                const recovered = routingStale || route.key_revision !== keyRevision;
                routingStale = routingNeedsReload = false;
                routingRetries = 0;
                if (recovered) {
                    Object.assign(route, data);
                    syncComposer();
                    updateFallbackDirty();
                    document.dispatchEvent(new Event("tarvx-routing-settings-changed"));
                }
                return true;
            } catch (_) {
                if (!currentCheck()) return false;
                markRoutingStale(routingNeedsReload);
                if (!document.hidden && routingRetries < routingRetryDelays.length) {
                    routingRetry = setTimeout(() => void verifySavedRouting(), routingRetryDelays[routingRetries++]);
                }
                return false;
            } finally {
                if (routingVerification === check) {
                    routingVerification = null;
                    if (routingStale) updateFallbackDirty();
                }
            }
        })();
        return check.promise;
    }
    window.addEventListener("storage", event => {
        if (event.key !== "tarvx-routing-revision:" + chatPageConfig.userId || event.newValue === String(routingState?.revision)) return;
        routingEpoch++;
        markRoutingStale(true);
        void verifySavedRouting(true);
    });
    function resumeRoutingVerification() {
        if (document.hidden) return;
        void refreshQuotaAvailability();
        void verifySavedRouting(true);
    }
    window.addEventListener("focus", resumeRoutingVerification);
    window.addEventListener("online", resumeRoutingVerification);
    document.addEventListener("visibilitychange", () => {
        if (!document.hidden && routingStale) resumeRoutingVerification();
    });

    modelAvailabilityButton.addEventListener("click", async function () {
        modelAvailabilityButton.disabled = true;
        modelAvailabilityResults.textContent =
            "Checking Gemini metadata and Groq/OpenRouter server configuration...";
        try {
            const response = await fetch("/models/availability", {
                cache: "no-store"
            });
            const data = await response.json();
            if (!response.ok) {
                throw new Error(data.error || "Availability check failed.");
            }
            if (data.revision === keySettingsRevision) showQuotaAvailability(data);
            const rows = data.models.map(item =>
                item.label + ": " + (
                    item.status === "listed"
                    ? "Model found — quota not checked"
                    : item.status === "unavailable"
                    ? "Model not available for this API key"
                    : item.status === "not_configured" ? providerName(item.model_id) + " is not configured on this server"
                    : item.status === "not_checked" ? providerName(item.model_id) + " configured — access and quota not checked"
                    : "Could not check model"
                )
            );
            modelAvailabilityResults.textContent =
                rows.join("\n") + "\n" + data.notice;
        } catch (error) {
            modelAvailabilityResults.textContent =
                error.message || "Unable to check models.";
        } finally {
            modelAvailabilityButton.disabled = false;
        }
    });

    applySavedFallback(savedFallbackMode, savedBackups);
    refreshQuotaAvailability();
    if(chatPageConfig.globalRoutingError)modelStatus.textContent=chatPageConfig.globalRoutingError;
    showModelDescription();

    modelSelector.addEventListener("change", async () => {
        const chosen = modelSelector.value;
        if (isRequestInProgress || routingReviewPending || preparingAttachment || fallbackSaving || modelSaving ||
            window.tarvxAutomationActive || !automaticBackupOrder.includes(chosen)) {
            syncComposer();
            return;
        }
        if (chosen === routingState?.primary) return;
        if (!routingState?.revision || routingStale || editorHasChanges()) {
            syncComposer();
            modelStatus.textContent = "Reload saved settings or finish any open fallback edits, then select the model again.";
            return;
        }
        const previous = routingState;
        const payload = {primary:chosen, revision:previous.revision, key_revision:keySettingsRevision};
        modelSaving = true;
        modelSelector.disabled = true;
        updateFallbackDirty();
        modelStatus.textContent = "Selecting " + modelName(chosen) + "…";
        try {
            const response = await fetch("/models/settings", {
                method:"POST", cache:"no-store", redirect:"error", signal:AbortSignal.timeout(10000),
                headers:{"Content-Type":"application/json", "X-CSRF-Token":csrfToken}, body:JSON.stringify(payload)
            });
            const data = await response.json().catch(() => null);
            if (!response.ok) throw Error(data?.error || "Could not select this model. Refresh the page and try again.");
            if (data?.primary !== chosen || data.effective_primary !== chosen || data.order?.[0] !== chosen ||
                data.revision !== previous.revision + 1 || data.key_revision !== keySettingsRevision ||
                data.mode !== previous.mode || data.max_attempts !== previous.max_attempts ||
                JSON.stringify(data.backups) !== JSON.stringify(previous.backups)) {
                throw Error("The selected model could not be confirmed.");
            }
            routingState = chatPageConfig.globalRouting = data;
            routingStale = routingNeedsReload = false;
            fallbackSaveError = "";
            applySavedFallback(data.mode, data.backups);
            try { localStorage.setItem("tarvx-routing-revision:" + chatPageConfig.userId, String(data.revision)); } catch (_) {}
            document.dispatchEvent(new Event("tarvx-routing-settings-changed"));
            modelStatus.textContent = quotaNotice(quotaAvailability[chosen]);
            void refreshQuotaAvailability();
        } catch (error) {
            // Reconcile a possibly committed selection without replaying the write.
            routingStale = true;
            try {
                const response = await fetch("/models/settings", {cache:"no-store", signal:AbortSignal.timeout(5000)});
                const current = await response.json();
                if (response.ok && current.key_revision === keySettingsRevision &&
                    Number.isSafeInteger(current.revision) && current.revision >= previous.revision &&
                    modelCatalog[current.primary]) {
                    routingState = chatPageConfig.globalRouting = current;
                    routingStale = routingNeedsReload = false;
                    savedLimit = current.max_attempts;
                    fallbackLimit.value = String(savedLimit);
                    applySavedFallback(current.mode, current.backups);
                    if (current.revision !== previous.revision) {
                        document.dispatchEvent(new Event("tarvx-routing-settings-changed"));
                    }
                }
            } catch (_) { /* Keep the verified send gate closed after an uncertain save. */ }
            syncComposer();
            modelStatus.textContent = routingStale ? "Could not confirm the model. Reload the page before sending."
                : routingState.primary === chosen ? "Selected " + modelName(chosen) + "." : error.message;
        } finally {
            modelSaving = false;
            updateFallbackDirty();
        }
    });

    // -------------------------
    // Retry failed prompts
    // -------------------------

    const canRetry = () => !conversationSendBlocked() && !isRequestInProgress && !modelSaving && !fallbackSaving && !fallbackDirty;
    function confirmRetryReplacement(invoker) {
        return window.tarvxConfirm({
            title: "Replace draft?",
            message: "Replace your current draft with this failed prompt?",
            confirmLabel: "Replace",
            invoker
        });
    }

    chat.addEventListener("click", async function (event) {
        const retryButton = event.target.closest(".retry-button");
        if (!retryButton || retryButton.disabled || outcomeUnknown ||
            document.querySelector("dialog[open]")) return;
        if (!canRetry()) {
            if (fallbackDirty) fallbackStatus.textContent = "Save your fallback settings before sending.";
            return;
        }

        const originalPrompt = retryButton.closest(".user-message")?.querySelector("p")?.textContent;
        if (!originalPrompt) return;
        const draft = promptInput.value;
        if (draft && draft !== originalPrompt) {
            if (!await confirmRetryReplacement(retryButton)) return;
            if (!retryButton.isConnected || retryButton.disabled || !canRetry() ||
                providerUnavailable() || conversationSendBlocked() || outcomeUnknown || promptInput.value !== draft) return;
        }

        // Reuse the existing form submission and backend protections.
        promptInput.value = originalPrompt;
        promptInput.dispatchEvent(new Event("input", { bubbles: true }));
        form.requestSubmit();
    });

    // Static and newly inserted sidebar forms share the same confirmation.
    // Static buttons remain disabled if the confirmation script cannot load.
    if (window.tarvxConfirm) {
        const confirmedDeletes = new WeakSet();
        document.addEventListener("submit", async event => {
            const deleteForm = event.target;
            if (!deleteForm.matches("form[data-confirm-delete]")) return;
            event.preventDefault();
            if (confirmedDeletes.has(deleteForm)) return;
            const confirmed = await window.tarvxConfirm({
                title: "Delete conversation?",
                message: "This will permanently delete this conversation.",
                confirmLabel: "Delete",
                danger: true,
                invoker: event.submitter || deleteForm.closest(".conversation-item")?.querySelector(".conversation-actions")
            });
            if (!confirmed || !deleteForm.isConnected || confirmedDeletes.has(deleteForm)) return;
            confirmedDeletes.add(deleteForm);
            // Keep the existing POST fields and skip the confirmation handler on submission.
            HTMLFormElement.prototype.submit.call(deleteForm);
        });
    }

    // Keep unsent text and any uncertain submission together in this tab.
    const draftPrefix = "chat-draft-v1:" + chatPageConfig.userId + ":";
    const legacyDraftKey = "chat-recovery-" + chatPageConfig.userId;
    const draftKey = id => draftPrefix + (id || "new");
    let submittedDraft = "";
    let draftRevision = 0;
    let loggingOut = false;
    let leftNewChat = false;
    let storedDraftId = conversationIdInput.value;
    let legacyDraftId;
    let existingNoticeDismissed = false;
    let existingRecoveryController = null;
    let recoveryPageDeparted = false;
    let pristineStarter = false;
    let insertingStarter = false;
    let newReceiptId = "";
    let existingDispatchId = "";
    let dispatchTimer;
    let dispatchCheckEpoch = 0;
    let receiptNoticeShown = false;
    let recoveryEdited = false;
    let recoveryInitialText = "";
    let recoverySource = "manual";
    let verifiedRecovery = null;
    let receiptEpoch = 0;
    let receiptTimer;
    let receiptController;
    const validReceipt = value => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
    window.tarvxStarterDraft = Object.freeze({
        isPristine: () => pristineStarter,
        insert: card => {
            if (!(card instanceof HTMLButtonElement) || !card.isConnected || card.disabled ||
                !card.matches(".starter-prompts button[data-starter-prompt]") ||
                isRequestInProgress || outcomeUnknown || window.tarvxAutomationActive ||
                document.querySelector("dialog[open]")) return false;
            insertingStarter = true;
            pristineStarter = true;
            try {
                promptInput.value = card.dataset.starterPrompt;
                promptInput.dispatchEvent(new Event("input", {bubbles:true}));
            } finally { insertingStarter = false; }
            return true;
        }
    });

    // A cached, departed New Chat must not rewrite a slot abandoned in a
    // later document. On browser Back, restore from current tab storage.
    window.addEventListener("pagehide", () => {
        leftNewChat = !conversationIdInput.value;
        recoveryPageDeparted = true;
        existingRecoveryController?.abort();
        stopReceiptChecks();
    });
    document.addEventListener("visibilitychange", () => {
        stopReceiptChecks();
        if (document.hidden) existingRecoveryController?.abort();
        if (document.hidden) { clearTimeout(dispatchTimer); ++dispatchCheckEpoch; }
        if (!document.hidden && !loggingOut && !leftNewChat) {
            startReceiptChecks();
            startDispatchChecks();
        }
    });
    window.addEventListener("pageshow", event => {
        if (event.persisted && leftNewChat) location.reload();
        else if (event.persisted && recoveryPageDeparted && conversationIdInput.value) {
            if (outcomeUnknown || Boolean(submittedDraft)) { location.reload(); return; }
            recoveryPageDeparted = false;
        }
    });

    function warnBeforeLosingDraft(event) {
        event.preventDefault();
        event.returnValue = true;
    }

    function retireLegacyDraft(id) {
        if (legacyDraftId !== id) return;
        sessionStorage.removeItem(legacyDraftKey);
        if (sessionStorage.getItem(legacyDraftKey) !== null) throw new Error("Storage removal failed");
        legacyDraftId = undefined;
    }

    function rememberDraft(unknown = outcomeUnknown || isRequestInProgress, firstSendSaved = false) {
        if (loggingOut || leftNewChat || (conversationIdInput.value && recoveryPageDeparted)) return false;
        const id = conversationIdInput.value;
        const text = pristineStarter && !unknown ? "" : promptInput.value;
        const hasDraft = Boolean(text || unknown || verifiedRecovery);
        let stored = false;
        try {
            if (firstSendSaved && storedDraftId !== id) {
                // Free the sent New Chat slot even if a newer edit will not fit.
                sessionStorage.removeItem(draftKey(storedDraftId));
                retireLegacyDraft(storedDraftId);
                storedDraftId = id;
            }
            // For unconfirmed sends, keep the original until the move succeeds.
            if (hasDraft) {
                const record = JSON.stringify({
                    id, text, submitted: unknown ? submittedDraft : "", unknown,
                    requestId: unknown && !id ? newReceiptId : "",
                    dispatchId: unknown && id ? existingDispatchId : "",
                    notificationShown: receiptNoticeShown,
                    editedAfterSubmit: recoveryEdited,
                    initialText: recoveryInitialText,
                    source: recoverySource,
                    verified: verifiedRecovery,
                    ...(unknown && id ? {noticeDismissed:existingNoticeDismissed} : {})
                });
                sessionStorage.setItem(draftKey(id), record);
                if (sessionStorage.getItem(draftKey(id)) !== record) throw new Error("Storage write failed");
            } else {
                sessionStorage.removeItem(draftKey(id));
                if (sessionStorage.getItem(draftKey(id)) !== null) throw new Error("Storage removal failed");
            }
            if (storedDraftId !== id) {
                sessionStorage.removeItem(draftKey(storedDraftId));
                if (sessionStorage.getItem(draftKey(storedDraftId)) !== null) throw new Error("Storage removal failed");
            }
            retireLegacyDraft(storedDraftId);
            storedDraftId = id;
            stored = true;
        } catch (_) { /* Storage denial must not break the composer. */ }

        // Use one native warning for links, shortcuts, reload and browser history.
        window.removeEventListener("beforeunload", warnBeforeLosingDraft);
        if (!stored && (hasDraft || promptInput.value)) window.addEventListener("beforeunload", warnBeforeLosingDraft);
        return stored;
    }

    function readDraft(id) {
        // Migrate by the record's own conversation, even if another chat is open.
        let legacy;
        try { legacy = JSON.parse(sessionStorage.getItem(legacyDraftKey)); } catch (_) {}
        const legacyId = legacy && String(legacy.id);
        if (legacy && /^(?:[1-9]\d*)?$/.test(legacyId)) {
            legacyDraftId = legacyId;
            try {
                const key = draftKey(legacyId);
                if (sessionStorage.getItem(key) === null) {
                    const record = JSON.stringify(legacy);
                    sessionStorage.setItem(key, record);
                    if (sessionStorage.getItem(key) !== record) throw new Error("Storage write failed");
                }
                retireLegacyDraft(legacyId);
            } catch (_) { /* Retain the old record if storage cannot migrate it. */ }
        }
        try {
            const draft = JSON.parse(sessionStorage.getItem(draftKey(id)));
            if (draft && String(draft.id) === id) return draft;
        } catch (_) {}
        return legacyId === id ? legacy : null;
    }
    async function checkRecoveryReadiness(id, userId, controller) {
        const started = Date.now();
        const timeout = setTimeout(() => controller.abort(), 8000);
        try {
            const response = await fetch("/conversation/" + encodeURIComponent(id) + "/recovery-readiness", {
                method: "GET", credentials: "same-origin", cache: "no-store", redirect: "error",
                headers: {"X-CSRF-Token": csrfToken}, signal: controller.signal
            });
            if (!response.ok || response.redirected ||
                !/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type") || "")) return null;
            const data = await response.json();
            const stamp = typeof data?.checked_at === "string" &&
                /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|\+00:00)$/.test(data.checked_at)
                ? Date.parse(data.checked_at) : NaN;
            if (controller.signal.aborted || data?.user_id !== userId || data.conversation_id !== id ||
                !Number.isFinite(stamp) || new Date(stamp).toISOString().slice(0, 19) !== data.checked_at.slice(0, 19) ||
                stamp < started - 5000 || stamp > Date.now() + 5000 ||
                typeof data.pending_send !== "boolean" || typeof data.unresolved_regeneration !== "boolean") return null;
            if (data.state === "blocked" && (data.pending_send || data.unresolved_regeneration)) return {blocked: true};
            return data.state === "clear_of_known_blocks" && !data.pending_send && !data.unresolved_regeneration
                ? {stamp, checkedAt: data.checked_at} : null;
        } finally {
            clearTimeout(timeout);
        }
    }

    async function resumeExistingChat(button, feedback, hint, panel) {
        if (button.disabled || existingRecoveryController || document.querySelector("dialog[open]")) return;
        const id = conversationIdInput.value, userId = String(chatPageConfig.userId);
        const key = draftKey(id);
        const revision = draftRevision, submission = submittedDraft, serial = chatRequestSerial;
        const draft = promptInput.value, plan = planSignature();
        const controller = new AbortController();
        const current = () => Boolean(id && outcomeUnknown && button.isConnected &&
            !controller.signal.aborted && !loggingOut && !recoveryPageDeparted && !document.hidden &&
            conversationIdInput.value === id && String(chatPageConfig.userId) === userId &&
            chatRequestSerial === serial && submittedDraft === submission &&
            draftRevision === revision && promptInput.value === draft && planSignature() === plan &&
            !isRequestInProgress && !activeChatRequest && !routingReviewPending &&
            !modelSaving && !fallbackSaving && !fallbackDirty &&
            !providerUnavailable() && !window.tarvxAutomationActive &&
            !conversationSendBlocked() && window.tarvxExistingRecoveryReady?.(id) === true);
        const unavailable = "Can't verify chat status right now. Try again.";
        const blocked = "This chat or another generation is still pending. Try checking again later.";
        if (!current()) {
            feedback.textContent = unavailable;
            return;
        }
        existingRecoveryController = controller;
        button.disabled = true;
        feedback.textContent = "Checking chat status…";
        let originalRecord;
        try {
            originalRecord = sessionStorage.getItem(key);
            const record = JSON.parse(originalRecord);
            if (record?.unknown !== true || String(record.id) !== id ||
                record.submitted !== submission || record.text !== draft ||
                storedDraftId !== id || legacyDraftId === id) throw new Error("Recovery draft unavailable");

            const first = await checkRecoveryReadiness(id, userId, controller);
            if (!current() || !first || first.blocked) {
                feedback.textContent = first?.blocked ? blocked : unavailable;
                return;
            }
            feedback.textContent = "";
            if (!await window.tarvxConfirm({
                title: "Resume this chat?",
                message: "We still can't confirm whether your previous message reached the AI. It could appear later. Review your history before intentionally sending it again. TARVX won't resend it automatically. Resume sending new messages here?",
                confirmLabel: "Resume chat",
                invoker: button
            })) return;

            if (!current() || sessionStorage.getItem(key) !== originalRecord) {
                feedback.textContent = unavailable;
                return;
            }
            feedback.textContent = "Checking chat status…";
            const second = await checkRecoveryReadiness(id, userId, controller);
            if (!current() || !second || second.blocked || second.stamp < first.stamp || second.checkedAt === first.checkedAt ||
                sessionStorage.getItem(key) !== originalRecord) {
                feedback.textContent = second?.blocked ? blocked : unavailable;
                return;
            }

            if (!rememberDraft(false)) {
                // Keep the uncertainty and its snapshots even if a write failed partway.
                rememberDraft(true);
                feedback.textContent = "Couldn't save recovery in your browser. Copy your draft before reloading.";
                return;
            }
            outcomeUnknown = false;
            submittedDraft = "";
            existingNoticeDismissed = false;
            hint.classList.remove("existing-recovery-status");
            hint.removeAttribute("role");
            hint.textContent = "Enter to send · Shift+Enter for newline";
            panel.replaceWith(hint);
            updateConversationSendControls();
            promptInput.focus();
        } catch (_) {
            feedback.textContent = unavailable;
        } finally {
            if (existingRecoveryController === controller) existingRecoveryController = null;
            button.disabled = false;
            if (button.isConnected && !loggingOut && !recoveryPageDeparted &&
                (document.activeElement === document.body || document.activeElement === button)) button.focus();
        }
    }

    function showExistingRecoveryStatus(storageFailed = false) {
        const hint = form.querySelector(".composer-hint");
        hint.classList.add("existing-recovery-status");
        hint.setAttribute("role", "status");
        const existingPanel = hint.closest(".existing-recovery-panel");
        if (existingPanel) existingPanel.replaceWith(hint);
        if (storageFailed) {
            hint.textContent = "Sending paused. Browser storage is unavailable; copy your draft before reloading.";
            return;
        }
        const link = document.createElement("a");
        link.href = "/new-chat";
        link.textContent = "start a new chat";
        hint.replaceChildren("Previous send unconfirmed. Refresh to review, or ", link, ".");
        const panel = document.createElement("div");
        panel.className = "existing-recovery-panel";
        const resume = document.createElement("button");
        resume.type = "button";
        resume.textContent = "Resume chat";
        const feedback = document.createElement("span");
        feedback.setAttribute("role", "status");
        if (existingDispatchId) {
            resume.textContent = "Check saved status";
            resume.onclick = () => { startDispatchChecks(); feedback.textContent = "Checking the exact saved request. Keep this draft until its outcome is confirmed."; };
        } else resume.onclick = () => resumeExistingChat(resume, feedback, hint, panel);
        hint.replaceWith(panel);
        panel.append(hint, resume, feedback);
    }

    function setRecoveryProgress(phase) {
        const progress=Boolean(phase);
        chat.classList.toggle("is-confirmed-progress",progress);
        form.classList.toggle("is-confirmed-progress",progress);
        let row=chat.querySelector(".confirmed-progress");
        if(progress&&!row){
            row=document.createElement("p");row.className="composer-loading confirmed-progress";row.setAttribute("role","status");
            const spinner=document.createElement("span");spinner.className="loading-spinner";spinner.setAttribute("aria-hidden","true");
            const text=document.createElement("span");text.className="recovery-progress-text";
            row.append(spinner,text);chat.append(row);
        }
        if(progress){
            const label=phase==="checking"?" Checking saved response…":phase==="reconciling"?" Restoring saved conversation…":" Generating response…";
            const text=row.querySelector(".recovery-progress-text");
            if(text.textContent!==label)text.textContent=label;
        }else row?.remove();
    }
    function startDispatchChecks() {
        clearTimeout(dispatchTimer);
        const epoch = ++dispatchCheckEpoch;
        const id = conversationIdInput.value, dispatch = existingDispatchId;
        if (!id || !validReceipt(dispatch) || !outcomeUnknown || isRequestInProgress) return;
        const active = () => epoch === dispatchCheckEpoch && outcomeUnknown && !isRequestInProgress &&
            !loggingOut && !recoveryPageDeparted && conversationIdInput.value === id && existingDispatchId === dispatch;
        const delays = [0, 1500, 3500, 7000, 12000];
        let readFailures=0;
        if(!chat.classList.contains("is-confirmed-progress"))setRecoveryProgress("checking");
        document.querySelectorAll(".dispatch-check-paused").forEach(node => node.remove());
        async function check(attempt) {
            if (!active() || document.hidden) return;
            try {
                const response = await fetch("/conversation/" + encodeURIComponent(id) + "/dispatch-status?dispatch_id=" + encodeURIComponent(dispatch),
                    {cache:"no-store", redirect:"error", headers:{"X-CSRF-Token":csrfToken}, signal:AbortSignal.timeout(8000)});
                const data = await response.json();
                if (!active()) return;
                const verifiedIdentity = response.ok && data.user_id === String(chatPageConfig.userId) &&
                    data.conversation_id === id && data.dispatch_id === dispatch;
                if(!verifiedIdentity)throw Error("Status not verified");
                readFailures=0;
                if(["saved","failed"].includes(data.state))setRecoveryProgress("reconciling");
                else setRecoveryProgress(data.state==="pending" && !data.committed_actions && attempt+1<delays.length);
                if (verifiedIdentity && Number.isInteger(data.committed_actions) && data.committed_actions > 0 &&
                    !["saved", "failed"].includes(data.state)) {
                    const notice = chat.querySelector(".existing-chat-recovery") || form.querySelector(".existing-recovery-panel");
                    if (notice && !notice.querySelector(".dispatch-action-confirmed")) {
                        const confirmation = document.createElement("p");
                        confirmation.className = "dispatch-action-confirmed";
                        confirmation.textContent = data.committed_actions + " assistant action(s) confirmed committed. The chat reply is not yet verified. Do not repeat the action; review saved Tasks or Memory.";
                        notice.append(confirmation);
                    }
                }
                if (verifiedIdentity && ["saved", "failed"].includes(data.state)) {
                    const before = promptInput.value;
                    if (data.state === "saved" && !recoveryEdited && recoverySource === "manual" && before === recoveryInitialText)
                        promptInput.value = "";
                    if (!rememberDraft(false)) {
                        promptInput.value = before;
                        rememberDraft(true);
                        setRecoveryProgress(false);
                        return;
                    }
                    outcomeUnknown = false;
                    submittedDraft = "";
                    existingDispatchId = "";
                    location.reload(); // Render authoritative saved history and normal retry controls.
                    return;
                }
            } catch (_) { if(active()){readFailures++;if(readFailures>=2||attempt+1>=delays.length)setRecoveryProgress(false);else setRecoveryProgress("checking");} /* Unknown delivery remains locked; never replay. */ }
            if (active() && attempt + 1 < delays.length)
                dispatchTimer = setTimeout(() => check(attempt + 1), delays[attempt + 1]);
            else if (active()) {
                // Exhausting read-only checks is not evidence of non-delivery.
                const notice = chat.querySelector(".existing-chat-recovery") || form.querySelector(".existing-recovery-panel");
                if (notice && !notice.querySelector(".dispatch-check-paused")) {
                    const status = document.createElement("p");
                    status.className = "dispatch-check-paused";
                    const link = document.createElement("a");
                    link.href = "/new-chat"; link.textContent = "start a new chat";
                    status.append("Automatic checks paused. Check saved status again later, or ", link,
                        " for unrelated work. Do not repeat this uncertain request; contact Support if it remains unresolved.");
                    notice.append(status);
                }
            }
        }
        void check(0);
    }
    window.addEventListener("focus", startDispatchChecks);
    window.addEventListener("online", startDispatchChecks);

    function showRecovery() {
        setRecoveryProgress(validReceipt(conversationIdInput.value?existingDispatchId:newReceiptId)?"checking":false);
        outcomeUnknown = true;
        sendButton.disabled = true;
        chat.querySelectorAll(".retry-button").forEach(button => { button.disabled = true; });
        const stored = rememberDraft(true);
        existingRecoveryController?.abort();
        chat.querySelectorAll(".recovery-notice").forEach(notice => notice.remove());
        const newChatRecovery = !conversationIdInput.value;
        if (!newChatRecovery) startDispatchChecks();
        if (!newChatRecovery && existingNoticeDismissed) {
            showExistingRecoveryStatus(!stored);
            return;
        }
        const notice = document.createElement("div");
        notice.className = "error-message recovery-notice";
        notice.setAttribute("role", "status");
        const heading = document.createElement("strong");
        heading.textContent = newChatRecovery ? "Message interrupted" : "Connection interrupted";
        const description = document.createElement("p");
        description.style.margin = ".35rem 0";
        description.textContent = "We couldn't confirm whether your last message was sent. It may already be saved. Refresh the chat to review it.";
        if (newChatRecovery) {
            notice.className = "new-chat-recovery recovery-notice";
            const alert = document.createElement("div");
            alert.className = "recovery-alert";
            description.textContent = "Checking whether your response was saved. Your draft is preserved.";
            if (!receiptNoticeShown && !validReceipt(newReceiptId)) {
                alert.append(heading, description);
                notice.append(alert);
                receiptNoticeShown = true;
                rememberDraft(true);
                setTimeout(() => alert.remove(), 5000);
            }
            const compact = document.createElement("p");
            compact.className = "recovery-compact-status";
            compact.textContent = newReceiptId
                ? "Checking saved response… Send is locked; your draft is kept."
                : "Outcome not confirmed; draft kept. Send is locked. This older request has no saved receipt.";
            notice.append(compact);
        } else {
            notice.className = "existing-chat-recovery recovery-notice";
            notice.append(heading, description);
        }
        let recoveryActionPending = false;
        const fresh = document.createElement("button");
        fresh.type = "button";
        fresh.className = "recovery-start-fresh";
        fresh.textContent = "Start fresh";
        function canStartFresh() {
            return !conversationIdInput.value && !isRequestInProgress && !leftNewChat &&
                outcomeUnknown && notice.isConnected && !recoveryActionPending;
        }
        function updateFresh() {
            fresh.hidden = Boolean(conversationIdInput.value || isRequestInProgress || recoveryActionPending);
        }
        const freshStatus = document.createElement("p");
        freshStatus.style.margin = ".35rem 0 0";
        freshStatus.hidden = true;
        fresh.onclick = async () => {
            if (!canStartFresh() || document.querySelector("dialog[open]")) return;
            const revision = draftRevision;
            const original = submittedDraft;
            recoveryActionPending = true;
            const confirmed = await window.tarvxConfirm({
                title: "Start fresh?",
                message: "The earlier request may have reached the server. Starting fresh discards this local draft and recovery notice. It does not delete a saved conversation, stop Gemini, or undo usage.",
                confirmLabel: "Start fresh",
                invoker: fresh
            });
            recoveryActionPending = false;
            if (!confirmed || !canStartFresh() || draftRevision !== revision || submittedDraft !== original) return;
            try {
                const rawLegacy = sessionStorage.getItem(legacyDraftKey);
                let legacy;
                try { legacy = JSON.parse(rawLegacy); } catch (_) { /* Leave an unrecognized record untouched. */ }
                const matchingLegacy = legacy && String(legacy.id) === "";
                sessionStorage.removeItem(draftKey(""));
                if (matchingLegacy) sessionStorage.removeItem(legacyDraftKey);
                if (sessionStorage.getItem(draftKey("")) !== null ||
                    (matchingLegacy && sessionStorage.getItem(legacyDraftKey) !== null)) throw new Error();
            } catch (_) {
                // Keep recovery visible if abandonment cannot survive a reload.
                rememberDraft(true);
                freshStatus.textContent = "Couldn't clear this recovery in your browser. Your message is still here. Try again when browser storage is available.";
                freshStatus.hidden = false;
                return;
            }
            stopReceiptChecks();
            outcomeUnknown = false;
            submittedDraft = "";
            newReceiptId = "";
            verifiedRecovery = null;
            promptInput.value = "";
            draftRevision++;
            window.removeEventListener("beforeunload", warnBeforeLosingDraft);
            notice.remove();
            // Replace this recovery page, with no resend or server mutation.
            location.replace("/new-chat");
        };
        if (!newChatRecovery) {
            const close = document.createElement("button");
            close.type = "button";
            close.textContent = "Close notice";
            close.onclick = () => {
                if (!outcomeUnknown || loggingOut || recoveryPageDeparted || !notice.isConnected) return;
                existingNoticeDismissed = true;
                showExistingRecoveryStatus(!rememberDraft(true));
                existingRecoveryController?.abort();
                notice.remove();
                promptInput.focus();
            };
            notice.append(close);
            const refresh = document.createElement("button");
            refresh.type = "button"; refresh.textContent = "Refresh chat";
            const status = document.createElement("p");
            status.style.margin = ".35rem 0 0";
            status.hidden = true;
            refresh.onclick = async () => {
                if (refresh.disabled || !outcomeUnknown || recoveryActionPending || loggingOut || recoveryPageDeparted || document.hidden) return;
                recoveryActionPending = true;
                updateFresh();
                refresh.disabled = true; status.hidden = true;
                const originalId = conversationIdInput.value, originalSubmission = submittedDraft;
                const current = () => !loggingOut && !recoveryPageDeparted && !document.hidden && notice.isConnected && outcomeUnknown &&
                    conversationIdInput.value === originalId && submittedDraft === originalSubmission;
                const controller = new AbortController();
                existingRecoveryController?.abort(); existingRecoveryController = controller;
                const deadline = setTimeout(() => controller.abort(), 8000);
                try {
                    const token = crypto.randomUUID();
                    const url = new URL(location.href);
                    url.searchParams.set("_chat_recovery", token);
                    if (conversationIdInput.value) url.searchParams.set("conversation_id", conversationIdInput.value);
                    // A fresh GET must return this account/chat, not a login page or gateway error.
                    const response = await fetch(url.href, {cache:"no-store", redirect:"error", signal:controller.signal});
                    if (!current()) return;
                    if (!response.ok || !(response.headers.get("content-type") || "").includes("text/html")) throw new Error();
                    const page = new DOMParser().parseFromString(await response.text(), "text/html");
                    if (!current()) return;
                    const refreshed = page.querySelector("#prompt-form");
                    if (!refreshed || refreshed.dataset.recoveryCheck !== token ||
                        refreshed.dataset.recoveryUser !== form.dataset.recoveryUser ||
                        page.querySelector("#conversation-id")?.value !== conversationIdInput.value) throw new Error();
                    existingNoticeDismissed = true;
                    if (!rememberDraft(true)) {
                        existingNoticeDismissed = false;
                        rememberDraft(true);
                        status.textContent = "Your browser couldn't keep your message for refresh. Copy it before reloading.";
                        status.hidden = false;
                        return;
                    }
                    // This proves only a fresh owned history page, never saved/failed delivery.
                    location.assign(url.href);
                } catch (_) {
                    if (!current()) return;
                    existingNoticeDismissed = false;
                    rememberDraft(true);
                    status.textContent = "Couldn't refresh the chat. Check your connection and try again.";
                    status.hidden = false;
                } finally {
                    clearTimeout(deadline);
                    if (existingRecoveryController === controller) existingRecoveryController = null;
                    recoveryActionPending = false;
                    refresh.disabled = false;
                    updateFresh();
                }
            };
            notice.append(refresh, status);
            if(validReceipt(existingDispatchId)){
                const checkSaved=document.createElement("button");
                checkSaved.type="button";checkSaved.textContent="Check saved status";
                checkSaved.onclick=()=>startDispatchChecks();
                notice.append(checkSaved);
            }
        }
        notice.append(fresh, freshStatus);
        chat.appendChild(notice);
        updateFresh();
        if (newChatRecovery && !isRequestInProgress) startReceiptChecks();
    }

    function stopReceiptChecks() {
        receiptEpoch++;
        clearTimeout(receiptTimer);
        receiptController?.abort();
        receiptController = null;
    }
    function matchingReceipt(rid) {
        if (loggingOut || leftNewChat || conversationIdInput.value || !outcomeUnknown || newReceiptId !== rid) return false;
        try {
            const record = JSON.parse(sessionStorage.getItem(draftKey("")));
            return record?.unknown === true && record.requestId === rid && String(record.id) === "";
        } catch (_) { return false; }
    }
    function savedDestination(data) {
        const validId = value => typeof value === "string" && /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= 9223372036854775807n;
        if (!data || !["saved", "failed"].includes(data.state) ||
            !validId(data.conversation_id) || !validId(data.prompt_id) || !["active", "archived"].includes(data.view)) return null;
        const url = new URL("/", location.origin);
        url.searchParams.set("conversation_id", data.conversation_id);
        url.searchParams.set("jump_message_id", data.prompt_id);
        if (data.view === "archived") url.searchParams.set("view", "archived");
        return url;
    }
    function showVerifiedLink(data) {
        const url = savedDestination(data);
        if (!url) return;
        let status = chat.querySelector(".recovery-verified");
        if (!status) {
            status = document.createElement("p");
            status.className = "recovery-verified";
            status.setAttribute("role", "status");
            chat.append(status);
        }
        const link = document.createElement("a");
        link.href = url.href;
        link.textContent = data.state === "saved" ? "Open saved conversation" : "Open failed prompt";
        status.replaceChildren(document.createTextNode(data.state === "saved" ? "Response saved. Your newer draft is kept. " : "Failure confirmed. Review the saved prompt before Retry. "), link);
    }
    function resolveReceipt(data, rid) {
        if (data.state === "rejected" && matchingReceipt(rid)) {
            stopReceiptChecks();
            outcomeUnknown = false;
            newReceiptId = "";
            submittedDraft = "";
            rememberDraft(false);
            const compact = chat.querySelector(".recovery-compact-status");
            if (compact) compact.textContent = "No model was called. Your draft is still available.";
            refreshQuotaAvailability();
            updateManualSendButton();
            return;
        }
        const url = savedDestination(data);
        if (!url || !matchingReceipt(rid)) return;
        if (data.state === "failed") {
            stopReceiptChecks();
            const compact = chat.querySelector(".recovery-compact-status");
            if (compact) compact.textContent = "Failure confirmed. Send is locked here; open the failed prompt to review Retry.";
            showVerifiedLink(data); // Never automatically retry or unlock a failed first request.
            return;
        }
        try {
            const destination = sessionStorage.getItem(draftKey(data.conversation_id));
            if (!fallbackDirty && !recoveryEdited && recoverySource === "manual" && promptInput.value === recoveryInitialText &&
                destination === null && !document.querySelector("dialog[open]")) {
                const prior = sessionStorage.getItem(draftKey(""));
                sessionStorage.removeItem(draftKey(""));
                if (sessionStorage.getItem(draftKey("")) !== null) throw new Error();
                stopReceiptChecks();
                leftNewChat = true;
                window.removeEventListener("beforeunload", warnBeforeLosingDraft);
                try { location.replace(url.href); }
                catch (_) { leftNewChat = false; sessionStorage.setItem(draftKey(""), prior); throw new Error(); }
                return;
            }
        } catch (_) {
            stopReceiptChecks();
            const compact = chat.querySelector(".recovery-compact-status");
            if (compact) compact.textContent = "Response saved, but browser recovery could not be safely cleared. Send remains locked; open the saved conversation.";
            window.addEventListener("beforeunload", warnBeforeLosingDraft);
            showVerifiedLink(data);
            return;
        }
        const oldSubmitted = submittedDraft;
        verifiedRecovery = data;
        outcomeUnknown = false;
        submittedDraft = "";
        newReceiptId = "";
        if (!rememberDraft(false)) {
            // A no-op/denied rewrite must not unlock a recovery that will reappear on reload.
            outcomeUnknown = true;
            submittedDraft = oldSubmitted;
            newReceiptId = rid;
            verifiedRecovery = null;
            rememberDraft(true);
            stopReceiptChecks();
            const compact = chat.querySelector(".recovery-compact-status");
            if (compact) compact.textContent = "Response saved, but browser recovery could not be safely cleared. Send remains locked; open the saved conversation.";
            showVerifiedLink(data);
            return;
        }
        stopReceiptChecks();
        chat.querySelectorAll(".recovery-notice").forEach(item => item.remove());
        showVerifiedLink(data);
        promptInput.dispatchEvent(new Event("input", {bubbles:true}));
    }
    function startReceiptChecks() {
        stopReceiptChecks();
        if (document.hidden || isRequestInProgress || !validReceipt(newReceiptId) || !matchingReceipt(newReceiptId)) return;
        const epoch = receiptEpoch, rid = newReceiptId;
        const delays = [0, 1500, 2500, 4000, 6000, 8000, 8000];
        let attempt = 0, readFailures=0;
        async function check() {
            if (epoch !== receiptEpoch || document.hidden || !matchingReceipt(rid)) return;
            const controller = new AbortController();
            receiptController = controller;
            const timeout = setTimeout(() => controller.abort(), 4000);
            try {
                const response = await fetch("/chat/new-request-status?request_id=" + encodeURIComponent(rid), {
                    cache:"no-store", redirect:"error", signal:controller.signal
                });
                if (!response.ok || !(response.headers.get("content-type") || "").includes("application/json")) throw new Error();
                const data = await response.json();
                if (epoch !== receiptEpoch || document.hidden || !matchingReceipt(rid)) return;
                readFailures=0;
                if(data.state==="rejected"||savedDestination(data)){
                    setRecoveryProgress("reconciling");
                    resolveReceipt(data, rid);
                    if(!leftNewChat)setRecoveryProgress(false);
                    return;
                }
                setRecoveryProgress(data.state==="pending" && attempt+1<delays.length);
            } catch (_) { if(epoch===receiptEpoch){readFailures++;setRecoveryProgress(readFailures<2&&attempt+1<delays.length?"checking":false);} /* Absence, timeout, login wall and DB errors all preserve the unknown lock. */ }
            finally { clearTimeout(timeout); if (receiptController === controller) receiptController = null; }
            if (epoch !== receiptEpoch || !matchingReceipt(rid) || document.hidden) return;
            attempt++;
            if (attempt < delays.length) receiptTimer = setTimeout(check, delays[attempt]);
            else {
                const compact = chat.querySelector(".recovery-compact-status");
                if (compact) compact.textContent = "Outcome not confirmed; draft kept. Send is locked. Automatic checks paused; return to this tab to check again.";
            }
        }
        void check();
    }
    const restoredDraft = readDraft(conversationIdInput.value);
    if (restoredDraft) {
        promptInput.value = typeof restoredDraft.text === "string" ? restoredDraft.text : "";
        submittedDraft = typeof restoredDraft.submitted === "string" ? restoredDraft.submitted : "";
        existingNoticeDismissed = Boolean(conversationIdInput.value) && restoredDraft.noticeDismissed === true;
        newReceiptId = !conversationIdInput.value && validReceipt(restoredDraft.requestId) ? restoredDraft.requestId : "";
        existingDispatchId = conversationIdInput.value && validReceipt(restoredDraft.dispatchId) ? restoredDraft.dispatchId : "";
        receiptNoticeShown = restoredDraft.notificationShown === true;
        recoveryEdited = restoredDraft.editedAfterSubmit === true;
        recoveryInitialText = typeof restoredDraft.initialText === "string" ? restoredDraft.initialText : promptInput.value;
        recoverySource = restoredDraft.source === "manual" ? "manual" : "external";
        verifiedRecovery = savedDestination(restoredDraft.verified) ? restoredDraft.verified : null;
        if (restoredDraft.unknown) showRecovery();
        else rememberDraft(false);
        if (verifiedRecovery && !restoredDraft.unknown) showVerifiedLink(verifiedRecovery);
        updatePromptInput();
    }
    promptInput.addEventListener("input", () => {
        if (!insertingStarter) {
            pristineStarter = false;
            if (isRequestInProgress || outcomeUnknown) recoveryEdited = true;
        }
        draftRevision++;
        rememberDraft();
    });
    document.querySelector('form[action="/logout"]')?.addEventListener("submit", () => {
        loggingOut = true;
        recoveryPageDeparted = true;
        existingRecoveryController?.abort();
        window.removeEventListener("beforeunload", warnBeforeLosingModelEdits);
        stopReceiptChecks();
        window.removeEventListener("beforeunload", warnBeforeLosingDraft);
        try {
            sessionStorage.removeItem(legacyDraftKey);
            for (let index = sessionStorage.length - 1; index >= 0; index--) {
                const key = sessionStorage.key(index);
                if (key?.startsWith(draftPrefix) || key?.startsWith("tarvx-edit-draft-" + chatPageConfig.userId + "-")) {
                    sessionStorage.removeItem(key);
                }
            }
        } catch (_) {}
    });

    let chatRequestSerial = 0;
    let preserveExternalDraft = false;
    // Keep the untouched external-send draft's Undo context through asynchronous
    // status reconciliation. Manual edits/submission retire that context.
    promptInput.addEventListener("input", () => { preserveExternalDraft = false; });
    let activeChatRequest = null;
    let routingReviewPending = false;
    async function reviewRouting(source) {
        const displayedPlan = planSignature();
        routingReviewPending = true;
        try {
            if (source === "regeneration" && window.tarvxWorkspace?.hasAttachment()) {
                fallbackStatus.textContent = "Remove the attachment before regenerating or editing. Dropbox files are shared only through a manual Send.";
                modelStatus.textContent = fallbackStatus.textContent;
                return false;
            }
            try {
                if (chatPageConfig.keySettingsInstalled) await window.tarvxKeySettings?.verify(keySettingsRevision);
            } catch (error) {
                modelStatus.textContent = error.message;
                return false;
            }
            if (!await verifySavedRouting()) return false;
            void refreshQuotaAvailability();
            if (routingStale || editorHasChanges() || displayedPlan !== planSignature()) {
                modelStatus.textContent = "Model settings changed. Check the current route before trying again.";
                return false;
            }
            return true;
        } catch (_) {
            markRoutingStale();
            fallbackStatus.textContent = "Could not verify model settings. Your draft is kept.";
            return false;
        } finally {
            routingReviewPending = false;
        }
    }
    function preparationError(message) {
        chat.querySelectorAll(".chat-send-error").forEach(item => item.remove());
        const notice = document.createElement("p");
        notice.className = "error-message chat-send-error";
        notice.dataset.outcome = "rejected";
        notice.setAttribute("role", "status");
        notice.textContent = message;
        chat.append(notice);
    }
    async function submitChat(override = null, source = "manual", retryTicket = null) {
        if (window.tarvxComposerAttachments?.blocksSend()) return {outcome:"blocked"};
        if (window.tarvxAutomationActive && source !== "auto") return {outcome:"blocked"};

        if (outcomeUnknown || conversationSendBlocked()) return;
        if (modelSettingsBlockReason(Boolean(retryTicket))) {
            updateModelBlockFeedback();
            return {outcome:"blocked"};
        }
        if (routingReviewPending || preparingAttachment || isRequestInProgress) return {outcome:"blocked"};
        const workspace = window.tarvxWorkspace;
        const initialPrompt = (override ?? promptInput.value).trim();
        const file = source === "manual" ? workspace?.selection() : null;
        const initialDraftRevision = draftRevision;
        const initialConversation = conversationIdInput.value;
        const manualSnapshotCurrent = () => !loggingOut && !recoveryPageDeparted && !leftNewChat &&
            draftRevision === initialDraftRevision && conversationIdInput.value === initialConversation &&
            (override ?? promptInput.value).trim() === initialPrompt && workspace?.selection() === file;
        if (!initialPrompt || (source === "manual" && workspace?.attachmentReady() === false)) return {outcome:"blocked"};
        const automationRevision=window.tarvxAutomationRevision||0;
        if (!await reviewRouting(source)) return {outcome:'blocked'};
        if(source==='auto' && automationRevision!==(window.tarvxAutomationRevision||0))return {outcome:'blocked'};
        if (isRequestInProgress || outcomeUnknown || conversationSendBlocked() || modelSettingsBlockReason(Boolean(retryTicket))) {
            updateModelBlockFeedback();
            return {outcome:"blocked"};
        }
        let newChatFallback = null;
        if (!conversationIdInput.value) {
            try {
                newChatFallback = currentFallbackConfig();
            } catch (error) {
                modelStatus.textContent = error.message;
                return;
            }
        }

        const prompt = override === null ? promptInput.value.trim() : override.trim();

        if (!prompt || (source === "manual" && !manualSnapshotCurrent())) return {outcome:"blocked"};
        let workspaceGrant = null;
        if (file) {
            preparingAttachment = true;
            document.dispatchEvent(new Event("tarvx-chat-request-state"));
            updateManualSendButton();
            const canDispatchFile = () => manualSnapshotCurrent() && !isRequestInProgress && !outcomeUnknown &&
                !conversationSendBlocked() && !modelSettingsBlockReason() && !window.tarvxAutomationActive &&
                !document.querySelector("dialog[open]");
            try {
                workspaceGrant = await workspace.prepareGrant(file, prompt, canDispatchFile);
            } finally {
                preparingAttachment = false;
                document.dispatchEvent(new Event("tarvx-chat-request-state"));
                updateManualSendButton();
            }
            if (!workspaceGrant || !canDispatchFile()) {
                workspace.revokeGrant(workspaceGrant);
                return {outcome:"blocked"};
            }
        }

        preserveExternalDraft = source !== "manual";
        const requestId = ++chatRequestSerial;
        const startedConversationId = conversationIdInput.value;
        const requestPageCurrent = () => !leftNewChat && (!startedConversationId ||
            (!loggingOut && !recoveryPageDeparted && conversationIdInput.value === startedConversationId));
        let verifiedResult = {outcome:"unknown"};
        activeChatRequest = {requestId, source, startedConversationId};
        const submittedRevision = draftRevision;
        const fromEmptyArchive = archivedSidebar && !conversationIdInput.value;
        submittedDraft = prompt;
        existingNoticeDismissed = false;
        pristineStarter = false;
        recoveryEdited = false;
        recoveryInitialText = promptInput.value;
        recoverySource = source;
        verifiedRecovery = null;
        receiptNoticeShown = false;
        newReceiptId = "";
        existingDispatchId = "";
        if (startedConversationId && !retryTicket) {
            try {
                existingDispatchId = crypto.randomUUID();
                if (!validReceipt(existingDispatchId)) throw new Error();
            } catch (_) {
                activeChatRequest = null;
                submittedDraft = "";
                preparationError("Secure request tracking is unavailable. Keep your draft and use a secure browser context.");
                return {outcome:"blocked"};
            }
        }
        if (!startedConversationId) {
            try {
                newReceiptId = crypto.randomUUID();
                if (!validReceipt(newReceiptId)) throw new Error();
            } catch (_) {
                activeChatRequest = null;
                submittedDraft = "";
                preparationError("Secure request tracking is unavailable. Keep your draft and use a secure browser context.");
                return {outcome:"blocked"};
            }
        }
        if (!rememberDraft(true) && (!startedConversationId || existingDispatchId)) {
            newReceiptId = "";
            existingDispatchId = "";
            submittedDraft = "";
            activeChatRequest = null;
            rememberDraft(false);
            preparationError("Your browser could not protect this send draft. Copy it and enable tab storage before sending.");
            return {outcome:"blocked"};
        }
        isRequestInProgress = true;
        if (workspaceGrant) workspace.clearAttachment();
        providerControls(); // Lock every progressive editor control with this immutable send snapshot.
        document.dispatchEvent(new Event("tarvx-chat-request-state"));
        sendButton.disabled = true;
        modelSelector.disabled = true;
        [fallbackModeSelect, ...fallbackSelectors, fallbackLimit]
            .forEach(control => { control.disabled = true; });

        chat.querySelectorAll(".retry-button").forEach(function (button) {
            button.disabled = true;
        });
        sendButton.textContent = "Sending...";
        loading.style.display = "block";
        loadingModelStatus.textContent =
            " Effective primary first; " + (fallbackModeSelect.value === "custom" ? "selected Custom backups only." : fallbackModeSelect.value === "off" ? "one attempt." : "displayed eligible backups if needed.");

        // Remove the empty-state message, if present
        const emptyState = chat.querySelector(".empty-state");
        if (emptyState) {
            emptyState.remove();
            // Keep the same textarea-first composer after the empty state is removed.
        }

        // Remove any previous error message
        const previousError = chat.querySelector(".error-message");
        if (previousError) {
            previousError.remove();
        }

        // Display the user's prompt immediately
        const userMessage = document.createElement("div");
        userMessage.className = "message user-message";

        const userName = document.createElement("strong");
        userName.textContent = "You";

        const userTime = createMessageTimestamp();

        const userText = document.createElement("p");
        userText.textContent = prompt;

        userMessage.append(userName, userTime, userText);
        ensureMessageCopyButton(userMessage);
        chat.appendChild(userMessage);
        chat.appendChild(loading);

        // Helper to keep the latest message visible
        function scrollToLatest() {
            userMessage.scrollIntoView({
                behavior: "auto",
                block: "start"
            });
        }

        scrollToLatest();

        try {
            const requestBody = new FormData(form);
            requestBody.set("model_id", modelSelector.value);
            requestBody.set("prompt", prompt);
            if (!startedConversationId) requestBody.set("new_chat_request_id", newReceiptId);
            else if (retryTicket) requestBody.set("automation_retry_ticket", retryTicket);
            else if (existingDispatchId) requestBody.set("chat_dispatch_id", existingDispatchId);
            requestBody.set("send_source", source);
            requestBody.set("credential_revision", keySettingsRevision);
            requestBody.set("routing_revision",String(routingState.revision));
            if (window.tarvxWorkspace?.available()) requestBody.set("workspace_expected", "1");
            if (workspaceGrant) requestBody.set("workspace_grant", workspaceGrant);
            effectiveOrder().forEach(id => requestBody.append("confirmed_models",id));


            const response = await fetch("/", {
                method: "POST",
                body: requestBody
            });

            const data = await response.json();
            if (!requestPageCurrent()) return verifiedResult;
            if (!data || typeof data !== "object" || (response.ok &&
                (data.outcome !== "saved" || typeof data.ai_message !== "string" ||
                    !/^[1-9]\d*$/.test(String(data.conversation_id)) ||
                    (startedConversationId && String(data.conversation_id) !== startedConversationId)))) {
                throw new Error("Unrecognized chat result");
            }
            if (data.outcome === "unknown" || (!response.ok && response.status >= 500 && !data.retry_allowed && data.outcome !== "rejected")) {
                // Bind a server-confirmed new conversation before preserving its draft.
                if (!newReceiptId && !conversationIdInput.value && /^[1-9]\d*$/.test(String(data.conversation_id))) {
                    conversationIdInput.value = String(data.conversation_id);
                    history.replaceState(null, "", "/?conversation_id=" + encodeURIComponent(data.conversation_id));
                }
                showRecovery();
                return verifiedResult;
            }

            // Add a newly created conversation to the sidebar
            if (
                data.is_new_conversation &&
                data.conversation_id
            ) {
                const conversationId = String(data.conversation_id);
                const conversationTitle = data.conversation_title || "New conversation";

                // Update current conversation and URL
                conversationIdInput.value = conversationId;

                window.history.replaceState(
                    null,
                    "",
                    "/?conversation_id=" + encodeURIComponent(conversationId)
                );

                // Enable exporting the newly created conversation
                exportMenu.hidden = false;
                document.getElementById("tools-export-empty").hidden = true;
                exportMenu.querySelector(".export-options").hidden = false;
                updateExportLinks(conversationId);

                // New-chat fallback settings were saved with this first prompt.
                if (newChatFallback) {
                    applySavedFallback(
                        newChatFallback.mode, newChatFallback.backups
                    );
                }

                const recent = document.getElementById("recent-conversations");
                if (recent) {
                    const item = document.getElementById("new-conversation-row").content.firstElementChild.cloneNode(true);
                    item.dataset.conversationId = conversationId;
                    const link = item.querySelector(".conversation-row > a");
                    link.href = "/conversation/" + conversationId;
                    link.textContent = conversationTitle;
                    link.className = "active";
                    link.setAttribute("aria-current", "page");
                    document.querySelectorAll(".conversation-row > a.active").forEach(previous => {
                        previous.classList.remove("active");
                        previous.removeAttribute("aria-current");
                    });
                    item.querySelector(".conversation-actions").setAttribute("aria-label", "Actions for " + conversationTitle);
                    item.querySelector("[data-conversation-state]").action = "/conversation/" + conversationId + "/state";
                    item.querySelector("[data-confirm-delete]").action = "/delete-conversation/" + conversationId;
                    const renameForm = item.querySelector(".rename-form");
                    renameForm.id = "rename-form-" + conversationId;
                    renameForm.action = "/rename-conversation/" + conversationId;
                    renameForm.elements.title.defaultValue = conversationTitle;
                    (document.getElementById("sidebar-recent-content") || recent).prepend(item);
                    document.querySelectorAll(".conversation-item [name=return_conversation_id]").forEach(input => {
                        input.value = conversationId;
                    });
                    updateConversationSearch();
                }
            }

            if (!response.ok) {
                verifiedResult = {outcome:data.outcome === "failed" ? "failed" : "rejected",
                    retryTicket: typeof data.automation_retry_ticket === "string" ? data.automation_retry_ticket : null,
                    autoRetrySafe:data.outcome === "failed" && data.auto_retry_safe === true && data.retry_allowed === true &&
                        String(data.conversation_id) === conversationIdInput.value && Boolean(data.user_message_id)};
                submittedDraft = "";
                newReceiptId = "";
                rememberDraft(false);
                if (data.error_code === "models_exhausted") {
                    const tried = (data.attempted_models || []).map(modelName);
                    modelStatus.textContent =
                        "Models attempted: " + tried.join(" → ") +
                        ". All failed.";
                }
                const errorMessage = document.createElement("div");
                errorMessage.className = "error-message chat-send-error";
                errorMessage.dataset.outcome = data.error_code === "request_in_progress" ? "pending" : verifiedResult.outcome;
                errorMessage.setAttribute("role", "status");
                errorMessage.textContent = data.quota ? quotaNotice(data.quota) :
                    data.error || "Something went wrong. Please try again.";

                if (data.error_code === "request_in_progress" || data.outcome === "rejected") {
                    // This prompt was rejected before being saved.
                    userMessage.remove();
                    chat.appendChild(errorMessage);

                    errorMessage.scrollIntoView({
                        behavior: "auto",
                        block: "nearest"
                    });
                } else {
                    userMessage.appendChild(errorMessage);

                    // Only offer Retry when the backend confirms
                    // that a prompt was saved in a conversation.
                    if (data.retry_allowed === true && data.conversation_id && data.user_message) {
                        const failedStatus = document.createElement("div");
                        failedStatus.className = "saved-message-status status-failed";
                        failedStatus.textContent = "⚠ AI response failed.";

                        const retryButton = document.createElement("button");
                        retryButton.type = "button";
                        retryButton.className = "retry-button";
                        retryButton.textContent = "↻ Retry";

                        userMessage.append(failedStatus, retryButton);
                        if (data.user_message_id) userMessage.id = "message-" + data.user_message_id;
                        document.dispatchEvent(new Event("tarvx-chat-updated"));

                        // Hide older consecutive identical failed messages
                        const allMessages = Array.from(
                            chat.querySelectorAll(".message")
                        );

                        let previousIndex = allMessages.indexOf(userMessage) - 1;

                        while (source === "manual" && previousIndex >= 0) {
                            const previous = allMessages[previousIndex];

                            if (
                                !previous.classList.contains("user-message") ||
                                !previous.querySelector(".status-failed") ||
                                previous.querySelector("p")?.textContent.trim() !== prompt
                            ) {
                                break;
                            }

                            previous.remove();
                            previousIndex--;
                        }
                    }

                    scrollToLatest();
                }

                return verifiedResult;
            }

            // Display the AI response
            const aiMessage = document.createElement("div");
            aiMessage.className = "message ai-message";
            if (data.user_message_id) {
                userMessage.id = "message-" + data.user_message_id;
                aiMessage.dataset.regenerationPrompt = data.user_message_id;
                aiMessage.id = "message-pending-" + data.user_message_id;
            }

            const aiName = document.createElement("strong");
            aiName.textContent = "AI";

            const aiTime = createMessageTimestamp();

            const aiResponse = document.createElement("div");
            aiResponse.className = "ai-response";

            renderAiMarkdown(aiResponse, data.ai_message || "");

            aiMessage.append(aiName, aiTime);

            if (data.model_used) {
                const modelLine = document.createElement("div");
                modelLine.className = "ai-model-line";

                const usedLabel = document.createElement("span");
                usedLabel.className = "ai-model-label";
                usedLabel.textContent =
                    data.model_used_label || modelName(data.model_used);
                usedLabel.title = data.model_version
                    ? "Provider reported model version: " + data.model_version
                    : "Provider did not report a model version";
                modelLine.appendChild(usedLabel);

                if (data.fallback_used) {
                    const backupLabel = document.createElement("span");
                    backupLabel.className = "fallback-label";
                    backupLabel.textContent = "Backup response";
                    modelLine.appendChild(backupLabel);
                }
                aiMessage.appendChild(modelLine);
                const skipped = (data.skipped_models || []).map(item => modelName(item.model_id));
                modelStatus.textContent = [
                    data.fallback_used ? "Backup used for this reply: " + modelName(data.model_used) + "." : "",
                    skipped.length ? "Unavailable candidates skipped: " + skipped.join(", ") + "." : ""
                ].filter(Boolean).join(" ");
            }

            if (data.assistant_result && typeof data.assistant_result === "object") {
                const card=document.createElement("div");
                card.className="assistant-result";
                card.dataset.assistantDetail=JSON.stringify({...data.assistant_result,prompt_id:String(data.user_message_id)});
                aiMessage.append(card);
            }
            aiMessage.appendChild(aiResponse);
            ensureMessageCopyButton(aiMessage);
            chat.appendChild(aiMessage);
            if(data.assistant_result)window.tarvxAssistantResult?.render(aiMessage,true);

            // Clear the input after a successful response
            if (source === "manual" && draftRevision === submittedRevision) promptInput.value = "";
            submittedDraft = "";
            newReceiptId = "";
            rememberDraft(false, true);
            updatePromptInput();

            scrollToLatest();
            // Do not await optional naming: the response/spinner/focus finish normally.
            window.requestConversationTitle?.(data);
            verifiedResult = {outcome:"saved", conversationId:String(data.conversation_id)};

        } catch (error) {
            if (!requestPageCurrent()) return verifiedResult;
            showRecovery();
            scrollToLatest();

        } finally {
            isRequestInProgress = false;
            refreshQuotaAvailability();
            if (outcomeUnknown && newReceiptId) startReceiptChecks();
            if (outcomeUnknown && existingDispatchId) startDispatchChecks();
            if (!requestPageCurrent()) return verifiedResult;
            const fresh = chat.querySelector(".recovery-start-fresh");
            if (fresh) fresh.hidden = Boolean(conversationIdInput.value);
            [fallbackModeSelect, ...fallbackSelectors, fallbackLimit]
                .forEach(control => { control.disabled = false; });
            providerControls();
            modelSelector.disabled =
                modelSaving || fallbackSaving || Boolean(window.tarvxAutomationActive);
            updateManualSendButton();

            chat.querySelectorAll(".retry-button").forEach(function (button) {
                button.disabled = outcomeUnknown || !canRetry();
            });
            sendButton.textContent = "Send";
            loading.style.display = "none";
            loadingModelStatus.textContent = "";
            if (source === "manual") promptInput.focus();
            const completed = {...activeChatRequest, ...verifiedResult, conversationId:conversationIdInput.value};
            activeChatRequest = null;
            document.dispatchEvent(new CustomEvent("tarvx-chat-request-complete", {detail:completed}));
            document.dispatchEvent(new Event("tarvx-chat-updated"));
            // A new conversation created from the empty Archive view belongs in Recent.
            if (fromEmptyArchive && conversationIdInput.value) window.location.reload();
        }
        return verifiedResult;
    }
    form.addEventListener("submit", event => { event.preventDefault();void submitChat(); });
    window.tarvxChat = Object.freeze({
        openAttachmentChat: id => {
            if (!/^[1-9]\d{0,18}$/.test(id) || conversationIdInput.value ||
                isRequestInProgress || routingReviewPending || preparingAttachment || outcomeUnknown ||
                modelSaving || fallbackSaving || loggingOut || leftNewChat || document.querySelector("dialog[open]"))
                throw Error("The New Chat composer changed. Open the saved chat from the sidebar.");
            if (sessionStorage.getItem(draftKey(id)) !== null)
                throw Error("The saved chat already has a draft in this tab. Open it from the sidebar.");
            if (promptInput.value) {
                const record = JSON.stringify({id, text:promptInput.value, submitted:"", unknown:false});
                sessionStorage.setItem(draftKey(id), record);
                if (sessionStorage.getItem(draftKey(id)) !== record)
                    throw Error("The draft could not be transferred. It remains in New Chat.");
            }
            // The destination now has its own draft. Leave the New Chat copy
            // intact if this tab cannot clear that slot safely.
            try { sessionStorage.removeItem(draftKey("")); } catch (_) {}
            leftNewChat = true;
            window.removeEventListener("beforeunload", warnBeforeLosingDraft);
            location.assign("/?conversation_id=" + id);
        },
        state: () => ({busy:isRequestInProgress || routingReviewPending || preparingAttachment, unknown:outcomeUnknown, request:activeChatRequest,
            preserveDraftUndo:preserveExternalDraft,
            conversationId:conversationIdInput.value,
            modelBlocked:providerUnavailable() || modelSaving || fallbackSaving || fallbackDirty,
            blocked:providerUnavailable() || outcomeUnknown || conversationSendBlocked() || modelSaving || fallbackSaving || fallbackDirty ||
                Boolean(document.querySelector('.exchange-editor'))}),
        submit: (prompt, source, retryTicket = null) => {
            if (!['quick','auto'].includes(source) || typeof prompt !== 'string' || !prompt.trim() || prompt.length>32000)
                return Promise.resolve({outcome:"blocked"});
            return submitChat(prompt, source, retryTicket);
        }
    });

    // -------------------------
    // User account menu
    // -------------------------

    const accountTrigger = document.getElementById("account-trigger");
    const accountMenu = document.getElementById("account-menu");

    function closeAccountMenu() {
        accountMenu.hidden = true;
        accountTrigger.setAttribute("aria-expanded", "false");
    }

    accountTrigger.addEventListener("click", function () {
        const willOpen = accountMenu.hidden;

        accountMenu.hidden = !willOpen;

        accountTrigger.setAttribute(
            "aria-expanded",
            String(willOpen)
        );
    });

    // Close when clicking outside
    document.addEventListener("click", function (event) {
        if (!event.target.closest(".account-section")) {
            closeAccountMenu();
        }
    });

    // Close with Escape
    document.addEventListener("keydown", function (event) {
        if (event.key === "Escape" && !accountMenu.hidden) {
            closeAccountMenu();
            accountTrigger.focus();
        }
    });

    // -------------------------
    // Responsive sidebar toggle
    // -------------------------

    const sidebar = document.getElementById("conversation-sidebar");
    const sidebarToggle = document.getElementById("sidebar-toggle");
    const sidebarClose = document.getElementById("sidebar-close");
    const sidebarBackdrop = document.getElementById("sidebar-backdrop");

    const mobileSidebarQuery = window.matchMedia("(max-width: 700px)");

    function updateSidebarState() {
        document.dispatchEvent(new Event("sidebar-state-changed"));
        const isMobile = mobileSidebarQuery.matches;

        const isOpen = isMobile
            ? document.body.classList.contains("sidebar-open")
            : !document.body.classList.contains("sidebar-collapsed");

        // Keep the backdrop synchronized with the sidebar.
        sidebarBackdrop.hidden = !(isMobile && isOpen);

        // Accessibility attributes.
        sidebarToggle.setAttribute("aria-expanded", String(isOpen));
        sidebarToggle.setAttribute(
            "aria-label",
            isOpen ? "Hide sidebar" : "Show sidebar"
        );

        sidebar.inert = !isOpen;

        // Prevent background scrolling while the mobile menu is open.
        document.body.style.overflow =
            isMobile && isOpen ? "hidden" : "";
    }

    function closeMobileSidebar() {
        document.body.classList.remove("sidebar-open");
        updateSidebarState();
    }

    // Toggle from the chat toolbar.
    sidebarToggle.addEventListener("click", function () {
        if (mobileSidebarQuery.matches) {
            document.body.classList.toggle("sidebar-open");
        } else {
            document.body.classList.toggle("sidebar-collapsed");
        }

        updateSidebarState();

        if (
            mobileSidebarQuery.matches &&
            document.body.classList.contains("sidebar-open")
        ) {
            sidebarClose.focus();
        }
    });

    // Mobile close button.
    sidebarClose.addEventListener("click", function () {
        closeMobileSidebar();
        sidebarToggle.focus();
    });

    // Click outside the sidebar.
    sidebarBackdrop.addEventListener("click", function () {
        closeMobileSidebar();
        sidebarToggle.focus();
    });

    // Escape closes mobile sidebar.
    document.addEventListener("keydown", function (event) {
        if (
            event.key === "Escape" &&
            !event.defaultPrevented &&
            !document.querySelector("dialog[open]") &&
            document.body.classList.contains("sidebar-open")
        ) {
            closeMobileSidebar();
            sidebarToggle.focus();
        }
    });

    // Reset sidebar state when crossing the mobile breakpoint.
    mobileSidebarQuery.addEventListener("change", function () {
        document.body.classList.remove(
            "sidebar-open",
            "sidebar-collapsed"
        );

        updateSidebarState();
    });

    // One visual title copy outside the clipped scroller. The link itself keeps
    // its full accessible name, so announcing the same text again is unnecessary.
    const titleTip = document.createElement("div");
    titleTip.className = "conversation-title-tooltip";
    titleTip.hidden = true;
    titleTip.setAttribute("aria-hidden", "true");
    const titleTipText = document.createElement("div");
    const titleTipHint = document.createElement("small");
    titleTipHint.textContent = "Focus the title and use Page Up or Page Down to read more.";
    titleTip.append(titleTipText, titleTipHint);
    document.body.append(titleTip);
    let titleTipLink = null;
    let titleTipMode = null;
    let titleTipTimer = null;
    const titleList = sidebar.querySelector(".conversation-list");
    const titleHoverDelay = 400;

    function hideTitleTip() {
        clearTimeout(titleTipTimer);
        titleTipTimer = null;
        titleTip.hidden = true;
        titleTipLink = null;
        titleTipMode = null;
    }

    function showTitleTip() {
        const link = titleTipLink;
        if (!link || !titleList.contains(link) || link.closest("[hidden],[inert]") ||
            document.querySelector("dialog[open]") || !link.clientWidth ||
            link.scrollWidth <= link.clientWidth ||
            (titleTipMode === "hover" && !link.matches(":hover")) ||
            (titleTipMode === "focus" && document.activeElement !== link)) {
            hideTitleTip();
            return;
        }
        const box = link.getBoundingClientRect();
        const listBox = titleList.getBoundingClientRect();
        const side = sidebar.getBoundingClientRect();
        const width = document.documentElement.clientWidth;
        const height = window.innerHeight;
        const margin = 8;
        if (box.bottom <= Math.max(0, listBox.top) || box.top >= Math.min(height, listBox.bottom)) {
            hideTitleTip();
            return;
        }

        const beside = width - side.right - 2 * margin >= 180;
        const aboveRoom = box.top - 2 * margin;
        const belowRoom = height - box.bottom - 2 * margin;
        const below = belowRoom >= aboveRoom;
        const room = beside ? height - 2 * margin : Math.max(aboveRoom, belowRoom);
        if (room < 36) {
            hideTitleTip();
            return;
        }
        const tipWidth = Math.min(360, beside ? width - side.right - 2 * margin : width - 2 * margin);
        const left = beside ? side.right + margin : Math.max(margin, Math.min(box.left, width - tipWidth - margin));
        titleTipText.textContent = link.textContent.trim();
        titleTipHint.hidden = true;
        titleTip.style.left = left + "px";
        titleTip.style.width = tipWidth + "px";
        titleTip.style.maxHeight = room + "px";
        titleTip.hidden = false;
        titleTipHint.hidden = titleTipText.scrollHeight <= titleTipText.clientHeight;
        const tipHeight = titleTip.getBoundingClientRect().height;
        const top = beside ? Math.max(margin, Math.min(box.top, height - tipHeight - margin)) :
            (below ? box.bottom + margin : box.top - tipHeight - margin);
        titleTip.style.top = top + "px";
    }

    function titleLinkFrom(target) {
        return target.closest?.(".conversation-row a") || null;
    }
    titleList.addEventListener("pointerover", function (event) {
        const link = titleLinkFrom(event.target);
        if (event.pointerType !== "mouse" || !link || link === titleTipLink ||
            link.contains(event.relatedTarget)) return;
        hideTitleTip();
        titleTipLink = link;
        titleTipMode = "hover";
        titleTipTimer = setTimeout(function () {
            titleTipTimer = null;
            showTitleTip();
        }, titleHoverDelay);
    });
    titleList.addEventListener("pointerout", function (event) {
        if (titleTipMode === "hover" && titleTipLink.contains(event.target) &&
            !titleTipLink.contains(event.relatedTarget)) hideTitleTip();
    });
    titleList.addEventListener("focusin", function (event) {
        const link = titleLinkFrom(event.target);
        if (!link?.matches(":focus-visible")) return;
        hideTitleTip();
        titleTipLink = link;
        titleTipMode = "focus";
        showTitleTip();
    });
    titleList.addEventListener("focusout", hideTitleTip);
    titleList.addEventListener("wheel", hideTitleTip, {passive: true});
    document.addEventListener("pointerdown", hideTitleTip, true);
    document.addEventListener("click", hideTitleTip, true);
    document.addEventListener("scroll", function (event) {
        if (event.target !== titleTipText) hideTitleTip();
    }, {capture: true, passive: true});
    document.addEventListener("keydown", function (event) {
        if (event.key === "Escape") hideTitleTip();
        if (!titleTip.hidden && titleTipLink === document.activeElement &&
            ["PageDown", "PageUp"].includes(event.key) && titleTipText.scrollHeight > titleTipText.clientHeight) {
            event.preventDefault();
            titleTipText.scrollTop += (event.key === "PageDown" ? 1 : -1) * titleTipText.clientHeight;
        }
    });
    window.addEventListener("scroll", hideTitleTip);
    window.addEventListener("resize", hideTitleTip);
    window.addEventListener("blur", hideTitleTip);
    window.addEventListener("pagehide", hideTitleTip);
    document.addEventListener("sidebar-state-changed", hideTitleTip);

    function refreshTitleTip() {
        if (titleTipLink && !titleList.contains(titleTipLink)) hideTitleTip();
        else if (!titleTip.hidden) showTitleTip();
    }
    document.addEventListener("conversation-title-updated", refreshTitleTip);
    new MutationObserver(refreshTitleTip).observe(titleList, {
        subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["hidden"],
    });
    new MutationObserver(function () {
        if (sidebar.inert || document.querySelector("dialog[open]")) hideTitleTip();
    }).observe(document.body, {subtree: true, attributes: true, attributeFilter: ["open", "inert"]});

    // Set the correct initial state.
    updateSidebarState();


// -------------------------
// Rename conversation
// -------------------------

function closeRenameForms(restoreFocus=false) {
    document.querySelectorAll(".rename-form.is-editing").forEach(form => {
        if (form.dataset.saving==="true") return;
        form.classList.remove("is-editing");
        form.style.display="";
        const input=form.elements.title;
        input.value=input.defaultValue;
        form.querySelector(".rename-error")?.replaceChildren();
        if(restoreFocus) form.closest(".conversation-item")?.querySelector(".conversation-actions")?.focus({preventScroll:true});
    });
}
function showRenameForm(conversationId) {
    const form=document.getElementById("rename-form-"+conversationId);
    if(!form || form.dataset.saving==="true")return;
    const open=form.classList.contains("is-editing");
    closeRenameForms();
    if(!open){form.classList.add("is-editing");form.elements.title.focus({preventScroll:true});form.elements.title.select();}
}
document.addEventListener("click",event=>{
    if(event.target.closest(".rename-cancel")){closeRenameForms(true);return;}
    if(!event.target.closest(".rename-form, [data-row-action=rename]"))closeRenameForms();
});
document.addEventListener("keydown",event=>{
    if(event.key!=="Escape" || !document.querySelector(".rename-form.is-editing"))return;
    event.preventDefault();event.stopImmediatePropagation();closeRenameForms(true);
},true);
document.addEventListener("submit",async event=>{
    const form=event.target.closest(".rename-form");
    if(!form)return;
    event.preventDefault();
    if(form.dataset.saving==="true")return;
    const input=form.elements.title,error=form.querySelector(".rename-error");
    const title=input.value.trim();
    if(!title){error.textContent="Enter a title.";return;}
    form.dataset.saving="true";input.readOnly=true;
    form.querySelectorAll("button").forEach(b=>b.disabled=true);error.textContent="";
    try {
        const reply=await fetch(form.action,{method:"POST",headers:{"X-TARVX-Inline-Rename":"1","X-CSRF-Token":csrfToken},body:new FormData(form),cache:"no-store",redirect:"error"});
        const data=await reply.json();
        if(!reply.ok||typeof data.title!=="string")throw Error(data.error||"Title was not confirmed.");
        const id=String(data.conversation_id);
        document.querySelectorAll(".conversation-item[data-conversation-id]").forEach(item=>{
            if(item.dataset.conversationId!==id)return;
            const link=item.querySelector(".conversation-row a");
            if(link){link.textContent=data.title;link.dataset.searchOriginalTitle=data.title;}
            item.querySelector(".conversation-actions")?.setAttribute("aria-label","Actions for "+data.title);
            const field=item.querySelector(".rename-form input[name=title]");
            if(field){field.defaultValue=data.title;field.value=data.title;}
        });
        form.elements.title.defaultValue=data.title;form.elements.title.value=data.title;
        delete form.dataset.saving;closeRenameForms(true);
        document.dispatchEvent(new Event("conversation-title-updated"));
    }catch(e){error.textContent=e.message||"Title save could not be confirmed. Reload before retrying.";}
    finally{delete form.dataset.saving;input.readOnly=false;form.querySelectorAll("button").forEach(b=>b.disabled=false);}
});

    // Enter = Send
    // Shift + Enter = New line

    promptInput.addEventListener("keydown", function (event) {

        if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();

            this.form.requestSubmit();
        }

    });


    function updateManualSendButton() {
        const prompt = promptInput.value.trim();
        sendButton.disabled = !prompt || providerUnavailable() ||
            conversationSendBlocked() || outcomeUnknown || isRequestInProgress || modelSaving || fallbackSaving ||
            fallbackDirty || preparingAttachment || Boolean(window.tarvxAutomationActive) || window.tarvxWorkspace?.attachmentReady() === false;
    }

    // Auto-resize textarea

    function updatePromptInput() {

        // Automatically resize the prompt box
        promptInput.style.height = "auto";

        const maxHeight = 200;

        promptInput.style.height =
            Math.min(promptInput.scrollHeight, maxHeight) + "px";

        // Enable Send only when text exists
        // and no request is already processing
        updateManualSendButton();

    }
    function updateConversationSendControls() {
        updatePromptInput();
        chat.querySelectorAll(".retry-button").forEach(button => {
            button.disabled = outcomeUnknown || !canRetry();
        });
    }
    document.addEventListener("tarvx-conversation-send-state", updateConversationSendControls);
    promptInput.addEventListener("input", updatePromptInput);
    updateConversationSendControls();


// -------------------------
// Show the composer when a conversation or new chat first opens.
// Search-result navigation has its own targeted scroll/highlight logic.
// -------------------------

window.history.scrollRestoration = "manual";

window.addEventListener("load", function () {
    const params = new URLSearchParams(window.location.search);

    // Never override a search-result jump, even on a long conversation.
    if (params.has("jump_message_id")) {
        return;
    }

    // On short New Chat views, start at the examples and let the page scroll naturally.
    if (document.querySelector(".starter-prompts") && !promptInput.value) return;

    // Saved Markdown/code blocks can change page height during rendering.
    // Wait for layout, then show the composer with a 24px bottom gap.
    if (!chat.querySelector(".empty-state")) { chat.scrollTop=chat.scrollHeight; return; }
    scheduleComposerAlignment({ instant: true });
});
