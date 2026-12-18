import { SEMANTIC_TERMS } from './semanticTerms.js';
import { DiagramAdapterManager } from './diagramAdapters.js?v=nested-xml-20261107';

class AlpsEditor {
    constructor() {
        this.editor = null;
        this.debounceTimer = null;
        this.alpsSchema = null;
        this.ajv = new Ajv({ allErrors: true, verbose: true });
        this.customAnnotations = [];
        this.isDebugMode = false;
        this.adapterManager = new DiagramAdapterManager();
        this.isLocalMode = window.location.protocol === 'file:'; // ローカルファイルで開いているかチェック
        // Portable static detection: prefer explicit flag; default to static when flag is absent
        const hasApi = (typeof window.ALPSEDITOR_HAS_API === 'boolean') ? window.ALPSEDITOR_HAS_API : false;
        this.isStaticMode = !hasApi || this.isLocalMode;
        this.initialUrlState = this.readSharedUrlState();
        this.viewMode = this.initialUrlState.view;
        this.isProfileValid = false;
        this.saveButton = null;
        // Each validation run gets a number; a run that is no longer the last one leaves the page alone
        this.validationRun = 0;
        // Ensure static/local environments use client-side diagramming before first preview
        if (this.isLocalMode || this.isStaticMode) {
            this.adapterManager.setAdapter('alps2dot');
        }
        this.SKELETON_SNIPPETS = [
            {
                caption: 'ALPS XML Skeleton',
                snippet: `<?xml version="1.0" encoding="UTF-8"?>
<alps version="1.0"
    xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
    xsi:noNamespaceSchemaLocation="https://alps-io.github.io/schemas/alps.xsd">
    <title>\${1:Profile Title}</title>
    <doc>\${2:}</doc>
    \${3}
</alps>`,
                meta: 'XML',
                type: 'snippet',
                score: 1000
            },
            {
                caption: 'ALPS JSON Skeleton',
                snippet: `{
    "$schema": "https://alps-io.github.io/schemas/alps.json",
    "alps": {
        "version": "1.0",
        "title": "\${1:Profile Title}",
        "doc": {
            "value": "\${2:}"
        },
        "descriptor": [
            \${3}
        ]
    }
}`,
                meta: 'JSON',
                type: 'snippet',
                score: 999
            }
        ];
        this.init();
    }

    async init() {
        document.addEventListener('DOMContentLoaded', async () => {
            this.setupEditMode();
            this.editor = ace.edit("editor");
            this.editor.setTheme("ace/theme/github");
            this.configureAceEditor();
            await this.loadDefaultXml();
            await this.setupCompletion();
            this.setupSaveShortcut();
            this.setupDragAndDrop();
            this.setupCompleteHref();
            this.setupDownloadButton();
            this.setupShareUrlButton();
            this.setupAdapterSelector();
            this.setupViewModeSelector();
            this.setupDiagramClickHandler();
            this.setupEditorSelectionHandler();
        });
    }

    configureAceEditor() {
        ace.require("ace/ext/language_tools");
        this.editor.setOptions({
            enableBasicAutocompletion: true,
            enableLiveAutocompletion: true,
            enableSnippets: true,
            wrap: true,
        });
    }

    async loadDefaultXml() {
        try {
            // Default ALPS XML embedded directly in JavaScript - no external files needed
            const defaultXml = `<?xml version="1.0" encoding="UTF-8"?>
<!--
Welcome to Alps Editor! Let's make API design fun and effective.

Keyboard shortcuts:
- F1: Show command palette (lists all shortcuts)
- F8: Toggle Preview mode
- Ctrl + Space: Show auto-completion snippets
- Ctrl + S: Download your work

Quick tips:
- To start from scratch, clear content and press Ctrl + Space, then select "Skeleton"
- Drag and drop an ALPS file (JSON, XML, or HTML) to open it

ALPS bridges vision and implementation, creating APIs that speak business and tech fluently.

Learn more:
- User Guide: https://alps-asd.github.io/alps-editor/user-guide.html
- ALPS Editor: https://github.com/alps-asd/alps-editor
- ALPS Specification: https://alps.io/
- app-state-diagram: https://www.app-state-diagram.com/
- Vocabulary: https://www.app-state-diagram.com/manuals/1.0/en/schema-org.html

Happy modeling! Remember, solid semantics supports the long-term evolution of your APIs. :)
-->
<alps
        xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
        xsi:noNamespaceSchemaLocation="https://alps-io.github.io/schemas/alps.xsd">
    <title>ALPS Online Shopping</title>
    <doc>This is a sample ALPS profile demonstrating the semantic descriptors
        and operations for a basic e-commerce system. It includes product listing,
        shopping cart management, and checkout process, serving as an educational
        example for ALPS implementation in online shopping contexts.</doc>

    <!-- Links -->
    <link rel="help" href="https://editor.app-state-diagram.com/user-guide.html" title="ALPS Editor User Guide"/>
    <link rel="help" href="https://www.app-state-diagram.com/" title="app-state-diagram"/>
    <link rel="help" href="https://datatracker.ietf.org/doc/html/draft-amundsen-richardson-foster-alps-07" title="ALPS Specification"/>
    <link rel="describedby" href="https://www.app-state-diagram.com/manuals/1.0/en/schema-org.html" title="Vocabulary Guide"/>

    <!-- Ontology -->
    <descriptor id="id" def="https://schema.org/identifier" title="identifier"/>
    <descriptor id="name" def="https://schema.org/name" title="name"/>
    <descriptor id="description" def="https://schema.org/description" title="description"/>
    <descriptor id="price" def="https://schema.org/price" title="price"/>
    <descriptor id="quantity" def="https://schema.org/Quantity" title="quantity"/>
    <descriptor id="email" def="https://schema.org/email" title="email"/>
    <descriptor id="address" def="https://schema.org/address" title="address"/>
    <descriptor id="reviewBody" def="https://schema.org/reviewBody" title="review text"/>
    <descriptor id="rating" def="https://schema.org/ratingValue" title="rating"/>

    <!-- Taxonomy -->
    <descriptor id="Home" title="Home Page" tag="flow-browse">
        <descriptor href="#goProductList"/>
    </descriptor>

    <descriptor id="ProductList" def="https://schema.org/ItemList" title="Product List" tag="collection flow-browse">
        <descriptor href="#id"/>
        <descriptor href="#name"/>
        <descriptor href="#description"/>
        <descriptor href="#goProductDetail"/>
        <descriptor href="#goCart"/>
    </descriptor>

    <descriptor id="ProductDetail" def="https://schema.org/Product" title="Product Detail" tag="item flow-browse flow-purchase flow-review">
        <descriptor href="#id"/>
        <descriptor href="#name"/>
        <descriptor href="#description"/>
        <descriptor href="#price"/>
        <descriptor href="#goProductList"/>
        <descriptor href="#doAddToCart"/>
        <descriptor href="#goReviewForm"/>
    </descriptor>

    <descriptor id="ReviewForm" def="https://schema.org/Review" title="Review Form" tag="flow-review">
        <descriptor href="#id"/>
        <descriptor href="#reviewBody"/>
        <descriptor href="#rating"/>
        <descriptor href="#goProductDetail"/>
        <descriptor href="#doSubmitReview"/>
    </descriptor>

    <descriptor id="Cart" def="https://schema.org/Cart" title="Shopping Cart" tag="collection flow-purchase">
        <descriptor href="#id"/>
        <descriptor href="#name"/>
        <descriptor href="#price"/>
        <descriptor href="#quantity"/>
        <descriptor href="#goProductList"/>
        <descriptor href="#goProductDetail"/>
        <descriptor href="#goCheckout"/>
        <descriptor href="#doUpdateQuantity"/>
        <descriptor href="#doRemoveItem"/>
    </descriptor>

    <descriptor id="Checkout" title="Checkout" tag="flow-purchase">
        <doc>Available only when cart has at least one item. Guest users can proceed without account.</doc>
        <descriptor href="#price"/>
        <descriptor href="#email"/>
        <descriptor href="#address"/>
        <descriptor href="#goCart"/>
        <descriptor href="#goPayment"/>
    </descriptor>

    <descriptor id="Payment" def="https://schema.org/PayAction" title="Payment" tag="flow-purchase">
        <descriptor href="#price"/>
        <descriptor href="#goCart"/>
        <descriptor href="#doPayment"/>
    </descriptor>

    <!-- Choreography -->
    <descriptor id="goProductList" type="safe" rt="#ProductList" rel="collection" title="View product list"/>

    <descriptor id="goProductDetail" type="safe" rt="#ProductDetail" rel="item" title="View product details">
        <descriptor href="#id"/>
    </descriptor>

    <descriptor id="goCart" type="safe" rt="#Cart" rel="collection" title="View shopping cart"/>

    <descriptor id="goCheckout" type="safe" rt="#Checkout" title="Proceed to checkout"/>

    <descriptor id="goPayment" type="safe" rt="#Payment" title="Proceed to payment"/>

    <descriptor id="goReviewForm" type="safe" rt="#ReviewForm" title="Write a review">
        <descriptor href="#id"/>
    </descriptor>

    <descriptor id="doAddToCart" type="unsafe" rt="#Cart" title="Add to cart">
        <doc>Adds product to cart. If the same product already exists, increments quantity instead of creating a duplicate entry.</doc>
        <descriptor href="#id"/>
        <descriptor href="#quantity"/>
    </descriptor>

    <descriptor id="doUpdateQuantity" type="idempotent" rt="#Cart" title="Update item quantity">
        <doc>Updates the quantity of an item in the cart. Set to 0 to remove.</doc>
        <descriptor href="#id"/>
        <descriptor href="#quantity"/>
    </descriptor>

    <descriptor id="doRemoveItem" type="idempotent" rt="#Cart" title="Remove item from cart">
        <doc>Removes the specified item from the cart completely.</doc>
        <descriptor href="#id"/>
    </descriptor>

    <descriptor id="doSubmitReview" type="unsafe" rt="#ProductDetail" title="Submit review">
        <doc>Submits a product review with rating and comment.</doc>
        <descriptor href="#id"/>
        <descriptor href="#reviewBody"/>
        <descriptor href="#rating"/>
    </descriptor>

    <descriptor id="doPayment" type="idempotent" rt="#ProductList" title="Complete payment">
        <doc>Processes payment and completes the order. Clears the cart on success.</doc>
    </descriptor>

</alps>`;

            // Use shared URL content first, then pre-loaded content if available (from CLI output)
            const sharedProfile = await this.loadProfileFromFragment();
            // asd --edit: the file as it is, even when empty, since Save compares against it
            const initialContent = window.ALPS_EDIT
                ? window.ALPS_INITIAL_CONTENT
                : sharedProfile !== null ? sharedProfile : window.ALPS_INITIAL_CONTENT || defaultXml;
            this.editor.setValue(initialContent);
            if (window.ALPS_EDIT) this.markSaved(initialContent);
            // Auto-detect mode
            const trimmed = initialContent.trim();
            if (trimmed.startsWith('{')) {
                this.editor.getSession().setMode("ace/mode/json");
            } else {
                this.editor.getSession().setMode("ace/mode/xml");
            }
        } catch (error) {
            this.handleError(error, 'Failed to load default XML');
        }
    }

    async setupCompletion() {
        try {
            if (this.isLocalMode) {
                // ローカルモード用の簡易スキーマ
                this.alpsSchema = {
                    type: "object",
                    properties: {
                        alps: {
                            type: "object",
                            properties: {
                                version: { type: "string" },
                                title: { type: "string" },
                                doc: { type: ["string", "object"] },
                                descriptor: {
                                    type: "array",
                                    items: { type: "object" }
                                }
                            }
                        }
                    }
                };
            } else {
                const schemaResponse = await axios.get('schemas/alps.json');
                this.alpsSchema = schemaResponse.data;
            }
        } catch (error) {
            this.handleError(error, 'Failed to load ALPS schema');
        }

        const originalSetAnnotations = this.editor.getSession().setAnnotations.bind(this.editor.getSession());
        this.editor.getSession().setAnnotations = (annotations) => {
            const combinedAnnotations = (annotations || []).concat(this.customAnnotations);
            originalSetAnnotations(combinedAnnotations);
        };

        this.editor.getSession().on('change', () => {
            this.validationRun++;
            // Save waits for the validation of what is in the editor now
            this.isProfileValid = false;
            this.updateSaveButton();
            clearTimeout(this.debounceTimer);
            this.debounceTimer = setTimeout(() => this.validateAndPreview(), 300);
        });

        this.validateAndPreview();
    }

    setupSaveShortcut() {
        document.addEventListener('keydown', (event) => {
            if ((event.ctrlKey || event.metaKey) && event.key === 's') {
                event.preventDefault();
                if (this.saveButton) {
                    // asd --edit: Ctrl+S saves to the file, never downloads
                    if (!this.saveButton.disabled) this.saveProfile();
                } else {
                    // Ctrl+S saves Profile (ALPS source)
                    document.getElementById('downloadProfile')?.click();
                }
            }
            // F8 toggles Preview mode on/off (returns to previous mode)
            if (event.key === 'F8') {
                event.preventDefault();
                this.togglePreviewMode();
            }
        });
    }

    togglePreviewMode() {
        const selector = document.getElementById('viewMode');
        if (!selector) return;

        if (selector.value === 'preview') {
            // Return to previous mode (stored before entering preview)
            const previousMode = this.previousViewMode || 'document';
            selector.value = previousMode;
            this.applyViewMode(previousMode);
            this.replaceSharedUrlState({ view: previousMode });
        } else {
            // Save current mode and switch to preview
            this.previousViewMode = selector.value;
            selector.value = 'preview';
            this.applyViewMode('preview');
            this.replaceSharedUrlState({ view: 'preview' });
        }
    }

    setupDragAndDrop() {
        const dropArea = document.getElementById('editor-container');
        dropArea.addEventListener('dragover', (event) => event.preventDefault());

        dropArea.addEventListener('drop', (event) => {
            event.preventDefault();
            const file = event.dataTransfer.files[0];

            if (file) {
                const reader = new FileReader();
                reader.onload = (e) => {
                    let content = e.target.result;
                    const fileExtension = file.name.split('.').pop().toLowerCase();

                    if (fileExtension === 'html') {
                        const parser = new DOMParser();
                        const doc = parser.parseFromString(content, 'text/html');
                        const codeElement = doc.querySelector('code');
                        if (codeElement) {
                            content = this.unescapeHtml(codeElement.textContent);
                        } else {
                            console.warn('No <code> element found in HTML file');
                            return;
                        }
                    }

                    this.editor.setValue(content);
                    console.log('Dropped:', file.name);
                    this.validateAndPreview();
                };
                reader.readAsText(file);
            }
        });
    }

    unescapeHtml(html) {
        const txt = document.createElement('textarea');
        txt.textContent = html; // Use textContent instead of innerHTML to prevent XSS
        return txt.value;
    }

    setupCompleteHref() {
        this.editor.commands.on('afterExec', (e) => {
            if (e.command.name === 'insertstring' && e.args === '#') {
                const existingCompleters = this.editor.completers || [];
                this.editor.completers = [this.hrefCompleter()];
                this.editor.execCommand('startAutocomplete');
                this.editor.completers = existingCompleters;
            }
        });
    }

    detectFileType(content) {
        content = content.trim();
        if (content.startsWith('{') || content.startsWith('[')) return 'JSON';
        if (content.startsWith('<')) return 'XML';
        return 'Unknown';
    }

    async validateAndPreview() {
        const run = ++this.validationRun;
        const content = this.editor.getValue();
        const fileType = this.detectFileType(content);
        document.getElementById('fileTypeDisplay').textContent = fileType;

        let validationResult;
        if (fileType === 'JSON') {
            this.editor.getSession().setMode('ace/mode/json');
            validationResult = this.validateJson(content);
            this.editor.completers = [this.alpsJsonCompleter()];
        } else if (fileType === 'XML') {
            this.editor.getSession().setMode('ace/mode/xml');
            validationResult = this.validateXml(content);
            this.editor.completers = [this.alpsXmlCompleter()];
        } else {
            validationResult = { isValid: false, errors: [{ row: 0, column: 0, text: 'Unknown file type', type: 'error' }] };
        }

        this.debugLog(`File type: ${fileType}, Local Validation: ${validationResult.isValid ? 'Success' : 'Failure'}`);

        // Save follows the profile's validity; a diagram that fails to render does not block it
        this.isProfileValid = validationResult.isValid;
        this.updateSaveButton();

        if (validationResult.isValid) {
            await this.updatePreview(content, fileType, run);
        } else {
            this.updateValidationMark(false);
            this.displayErrors(validationResult.errors);
        }

        if (run !== this.validationRun) return;
        this.editor.getSession().setAnnotations(validationResult.errors);
    }

    async updatePreview(content, fileType, run) {
        try {
            this.debugLog(`Using ${this.adapterManager.getCurrentAdapter().getName()} for diagram generation`);

            // Use the adapter manager to generate diagram
            const diagram = await this.adapterManager.generateDiagram(content, fileType);
            // The content was edited while the diagram was drawn; the newer run updates the page
            if (run !== this.validationRun) return;

            const iframe = document.getElementById('preview-frame');
            // Apply view mode after iframe loads
            iframe.onload = () => {
                const mode = document.getElementById('viewMode')?.value || 'document';
                this.applyViewMode(mode);
                this.applyDiagramUrlStateToFrame();
            };
            if (diagram && typeof diagram === 'object' && typeof diagram.html === 'string') {
                iframe.removeAttribute('src');
                iframe.srcdoc = diagram.html;
            } else {
                iframe.removeAttribute('srcdoc');
                iframe.src = diagram;
            }
            this.debugLog('Preview updated');
            this.updateValidationMark(true);
            this.displayErrors([]);

        } catch (error) {
            if (run !== this.validationRun) return;
            this.handleError(error, 'Diagram generation failed');
            this.updateValidationMark(false);
            const apiErrors = [{
                row: 0,
                column: 0,
                text: 'Diagram generation failed: ' + error.message,
                type: 'error'
            }];
            this.displayErrors(apiErrors);
        }
    }

    getDefaultViewMode() {
        return window.ALPS_INITIAL_CONTENT ? 'preview' : 'document';
    }

    getTagsFromValues(values) {
        return values
            .flatMap(value => String(value).split(','))
            .map(tag => tag.trim())
            .filter(Boolean);
    }

    normalizeSizeMode(size) {
        if (size === 'compact') return 'half';
        return ['original', 'fit', 'half'].includes(size) ? size : '';
    }

    readSharedUrlState() {
        const profile = this.getProfileFragment();
        const fragmentParams = profile ? new URLSearchParams(window.location.hash.substring(1)) : null;
        const params = new URLSearchParams(window.location.search);
        const rawView = params.get('view');
        const rawLabel = params.get('label');
        // asd --edit does not read a profile in the URL, nor take it for a descriptor anchor
        const isIgnoredProfile = window.ALPS_EDIT && this.isProfileFragment();
        const rawHash = profile ? fragmentParams.get('hash') || '' : isIgnoredProfile ? '' : window.location.hash;
        return {
            view: ['document', 'diagram', 'preview'].includes(rawView) ? rawView : this.getDefaultViewMode(),
            tag: this.getTagsFromValues(params.getAll('tag')),
            tagOnly: params.get('tagOnly') === '1',
            label: rawLabel === 'title' ? 'title' : 'id',
            size: this.normalizeSizeMode(params.get('size')),
            profile,
            hash: profile ? rawHash : rawHash ? decodeURIComponent(rawHash.substring(1)) : ''
        };
    }

    replaceSharedUrlState(nextState) {
        const currentState = this.readSharedUrlState();
        const state = { ...currentState, ...nextState };
        const url = new URL(window.location.href);

        if (state.view && state.view !== this.getDefaultViewMode()) {
            url.searchParams.set('view', state.view);
        } else {
            url.searchParams.delete('view');
        }

        url.searchParams.delete('tag');
        if (Array.isArray(state.tag) && state.tag.length > 0) {
            url.searchParams.set('tag', state.tag.join(','));
        }

        if (state.tagOnly) {
            url.searchParams.set('tagOnly', '1');
        } else {
            url.searchParams.delete('tagOnly');
        }

        if (state.label === 'title') {
            url.searchParams.set('label', 'title');
        } else {
            url.searchParams.delete('label');
        }

        const size = this.normalizeSizeMode(state.size);
        if (size) {
            url.searchParams.set('size', size);
        } else {
            url.searchParams.delete('size');
        }

        // asd --edit keeps no profile in the URL, whatever a message from the preview says
        if (state.profile && !window.ALPS_EDIT) {
            const hashParams = new URLSearchParams();
            hashParams.set('profile', state.profile);
            if (state.hash) {
                hashParams.set('hash', state.hash);
            }
            url.hash = hashParams.toString();
        } else {
            url.hash = state.hash ? '#' + encodeURIComponent(state.hash) : '';
        }
        window.history.replaceState(null, '', url.toString());
    }

    getDiagramUrlState() {
        const state = this.readSharedUrlState();
        return {
            tag: state.tag,
            tagOnly: state.tagOnly,
            label: state.label,
            size: state.size,
            hash: state.hash
        };
    }

    applyDiagramUrlStateToFrame() {
        const iframe = document.getElementById('preview-frame');
        if (!iframe?.contentWindow) return;
        iframe.contentWindow.postMessage({
            type: 'applyUrlState',
            state: this.getDiagramUrlState()
        }, '*');
    }

    setupAdapterSelector() {
        // Always use alps2dot adapter
        this.adapterManager.setAdapter('alps2dot');
    }

    setupViewModeSelector() {
        const selector = document.getElementById('viewMode');
        if (!selector) return;

        selector.value = this.initialUrlState.view;
        this.applyViewMode(selector.value);

        selector.addEventListener('change', (event) => {
            const mode = event.target.value;
            this.applyViewMode(mode);
            this.replaceSharedUrlState({ view: mode });
        });
    }

    applyViewMode(mode) {
        this.viewMode = mode;
        this.updateSaveButton();
        const iframe = document.getElementById('preview-frame');
        const editorContainer = document.getElementById('editor-container');

        // Handle editor visibility for preview mode
        if (editorContainer) {
            editorContainer.style.display = mode === 'preview' ? 'none' : '';
        }

        // A message, not the frame's document: asd --edit sandboxes the preview in its own origin
        iframe?.contentWindow?.postMessage({ type: 'applyViewMode', mode }, '*');
    }

    /** The preview's page and diagram as they are now, or null when there is no preview. */
    readPreview() {
        const frame = document.getElementById('preview-frame')?.contentWindow;
        return new Promise((resolve) => {
            const onMessage = (event) => {
                if (event.source !== frame || event.data?.type !== 'preview') return;
                clearTimeout(timer);
                window.removeEventListener('message', onMessage);
                resolve(event.data);
            };
            // A blank frame (no preview yet) does not answer
            const timer = setTimeout(() => {
                window.removeEventListener('message', onMessage);
                resolve(null);
            }, 2000);
            window.addEventListener('message', onMessage);
            frame?.postMessage({ type: 'readPreview' }, '*');
        });
    }

    displayErrors(errors) {
        const errorContainer = document.getElementById('error-container');
        if (!errors.length) {
            errorContainer.style.display = 'none';
            return;
        }

        // Clear container and create elements safely to prevent XSS
        errorContainer.innerHTML = '';

        const errorTitle = document.createElement('div');
        errorTitle.className = 'error-title';
        errorTitle.textContent = 'Errors';
        errorContainer.appendChild(errorTitle);

        errors.forEach(error => {
            const errorMessage = document.createElement('div');
            errorMessage.className = 'error-message';
            errorMessage.textContent = error.text;

            const errorLocation = document.createElement('div');
            errorLocation.className = 'error-location';
            errorLocation.textContent = `Line: ${error.row + 1}, Column: ${error.column + 1}`;

            errorContainer.appendChild(errorMessage);
            errorContainer.appendChild(errorLocation);
        });
        errorContainer.style.display = 'block';
    }

    validateJson(content) {
        try {
            const data = JSON.parse(content);
            const validate = this.ajv.compile(this.alpsSchema);
            if (!validate(data)) {
                this.debugLog('JSON schema validation failed');
                const errors = this.processAjvErrors(validate.errors, content);
                return { isValid: false, errors };
            }
            return { isValid: true, errors: [] };
        } catch (error) {
            const position = this.getPositionFromJsonParseError(error, content);
            return {
                isValid: false,
                errors: [{ row: position.line, column: position.column, text: `JSON Parse Error: ${error.message}`, type: 'error' }]
            };
        }
    }

    getPositionFromJsonParseError(error, content) {
        const match = error.message.match(/at position (\d+)/);
        if (match) {
            const position = parseInt(match[1], 10);
            const lines = content.slice(0, position).split('\n');
            return { line: lines.length - 1, column: lines[lines.length - 1].length };
        }
        return { line: 0, column: 0 };
    }

    processAjvErrors(ajvErrors, content) {
        return ajvErrors.map(error => {
            const location = this.getLocationFromJsonPointer(error.dataPath, content);
            return {
                row: location.line,
                column: location.column,
                text: `Schema Error: ${error.message} at ${error.dataPath}`,
                type: 'error'
            };
        });
    }

    getLocationFromJsonPointer(jsonPointer, content) {
        try {
            const path = jsonPointer.split('/').slice(1);
            let currentObj = JSON.parse(content);
            let line = 0;
            let column = 0;

            for (const key of path) {
                if (currentObj.hasOwnProperty(key)) {
                    const index = content.indexOf(`"${key}"`);
                    if (index !== -1) {
                        const beforeKey = content.slice(0, index);
                        const lines = beforeKey.split('\n');
                        line = lines.length - 1;
                        column = lines[lines.length - 1].length;
                        currentObj = currentObj[key];
                    } else {
                        return { line: 0, column: 0 };
                    }
                } else {
                    return { line: 0, column: 0 };
                }
            }

            return { line, column };
        } catch (e) {
            return { line: 0, column: 0 };
        }
    }

    validateXml(content) {
        const parser = new DOMParser();
        const xmlDoc = parser.parseFromString(content, 'text/xml');
        const parseError = xmlDoc.getElementsByTagName('parsererror')[0];

        if (parseError) {
            const errorMessage = parseError.textContent || "Unknown XML parse error";
            this.debugLog('Invalid XML form');
            const lineMatch = errorMessage.match(/line (\d+)/);
            const columnMatch = errorMessage.match(/column (\d+)/);
            const line = lineMatch ? parseInt(lineMatch[1], 10) - 1 : 0;
            const column = columnMatch ? parseInt(columnMatch[1], 10) - 1 : 0;

            return {
                isValid: false,
                errors: [{ row: line, column: column, text: `XML Parse Error: ${errorMessage}`, type: 'error' }]
            };
        }
        return { isValid: true, errors: [] };
    }

    updateValidationMark(isValid) {
        const downloadBtn = document.getElementById('downloadBtn');
        if (downloadBtn) {
            if (isValid) {
                downloadBtn.classList.remove('disabled');
            } else {
                downloadBtn.classList.add('disabled');
            }
        }
    }

    setupDownloadButton() {
        // Hide download menu in local mode (file:// protocol)
        if (this.isLocalMode) {
            const downloadMenu = document.querySelector('.download-menu');
            if (downloadMenu) downloadMenu.style.display = 'none';
            return;
        }

        // HTML download - get from iframe (Profile already embedded as hidden)
        document.getElementById('downloadHtml')?.addEventListener('click', async () => {
            const preview = await this.readPreview();
            if (!preview) {
                alert('No preview available');
                return;
            }
            this.downloadFile(preview.html, 'alps.html', 'text/html');
            this.closeDownloadMenu();
        });

        // SVG download - extract from iframe
        document.getElementById('downloadSvg')?.addEventListener('click', async () => {
            const preview = await this.readPreview();
            if (!preview?.svg) {
                alert('No SVG available');
                return;
            }
            this.downloadFile(preview.svg, 'alps-diagram.svg', 'image/svg+xml');
            this.closeDownloadMenu();
        });

        // Mermaid download - generate from ALPS content
        document.getElementById('downloadMermaid')?.addEventListener('click', () => {
            const content = this.editor.getValue();
            const mermaid = this.generateMermaid(content);
            if (mermaid) {
                this.downloadFile(mermaid, 'alps-diagram.mmd', 'text/plain');
                this.closeDownloadMenu();
            }
        });

        // Profile download - ALPS source from editor
        document.getElementById('downloadProfile')?.addEventListener('click', () => {
            const content = this.editor.getValue();
            const fileType = this.detectFileType(content);
            const filename = fileType === 'JSON' ? 'alps-profile.json' : 'alps-profile.xml';
            const mimeType = fileType === 'JSON' ? 'application/json' : 'application/xml';
            this.downloadFile(content, filename, mimeType);
            this.closeDownloadMenu();
        });
    }

    // asd --edit serves the editor with window.ALPS_EDIT; Save writes the profile back to the file.
    setupEditMode() {
        if (!window.ALPS_EDIT) return;
        // The token is in a cookie now; keep it out of the address bar and of Share URLs.
        const url = new URL(window.location.href);
        url.searchParams.delete('token');
        // A profile in the URL is not what this editor edits (see readSharedUrlState)
        if (this.isProfileFragment()) url.hash = '';
        window.history.replaceState(null, '', url.toString());
        // The preview shows the profile's own content; in an opaque origin it cannot reach the file.
        document.getElementById('preview-frame').setAttribute('sandbox', 'allow-scripts allow-popups');

        this.editVersion = window.ALPS_EDIT.version;
        this.saveTitle = 'Save to the file (Ctrl/Cmd+S)';
        this.saveButton = document.createElement('button');
        this.saveButton.id = 'saveButton';
        this.saveButton.textContent = 'Save';
        this.saveButton.addEventListener('click', () => this.saveProfile());
        document.getElementById('shareUrlButton').after(this.saveButton);
        this.updateSaveButton();
    }

    updateSaveButton() {
        const button = this.saveButton;
        if (!button || this.isSaving) return;
        const isPreview = this.viewMode === 'preview';
        button.disabled = isPreview || !this.isProfileValid;
        if (isPreview) {
            button.title = 'Leave Preview to edit and save (F8)';
        } else {
            button.title = this.isProfileValid ? this.saveTitle : 'Fix the errors to save';
        }
    }

    /** Remembers what the file holds now, and how the editor shows it. */
    markSaved(content) {
        this.savedContent = content;
        // The editor joins lines with one line ending; the file may mix CRLF and LF
        this.savedBuffer = this.editor.getValue();
    }

    async saveProfile() {
        const button = this.saveButton;
        const showResult = (text) => {
            clearTimeout(this.saveResultTimer);
            button.textContent = text;
            this.saveResultTimer = setTimeout(() => { button.textContent = 'Save'; }, 1500);
        };
        const buffer = this.editor.getValue();
        // Unedited, Save sends the file's own bytes: nothing is rewritten, and the -o page is regenerated
        const body = buffer === this.savedBuffer ? this.savedContent : buffer;
        this.isSaving = true;
        button.disabled = true;
        try {
            const response = await fetch('/profile', {
                method: 'PUT',
                headers: { 'X-Alps-Base': this.editVersion },
                body
            });
            const data = await response.json();
            if (!response.ok) {
                showResult('Not saved');
                alert(data.error);
                return;
            }
            this.editVersion = data.version;
            this.savedContent = body;
            this.savedBuffer = buffer;
            const time = new Date().toLocaleTimeString();
            if (this.editor.getValue() !== buffer) {
                // Edited while saving: what is in the editor now is not saved yet
                this.saveTitle = `Saved at ${time} without the edits made since (Ctrl/Cmd+S)`;
                showResult('Edited since');
                return;
            }
            this.saveTitle = `Saved at ${time} (Ctrl/Cmd+S)`;
            showResult('Saved ✓');
        } catch (error) {
            showResult('Not saved');
            alert(error.message);
        } finally {
            this.isSaving = false;
            this.updateSaveButton();
        }
    }

    setupShareUrlButton() {
        const button = document.getElementById('shareUrlButton');
        if (!button) return;
        button.dataset.originalText = button.dataset.originalText || button.textContent || 'Share URL';

        button.addEventListener('click', async () => {
            if (button._copyTimeoutId) {
                clearTimeout(button._copyTimeoutId);
                button._copyTimeoutId = null;
            }
            const originalText = button.dataset.originalText;
            button.disabled = true;
            try {
                const shareUrl = await this.createProfileShareUrl();
                if (!navigator.clipboard?.writeText) {
                    throw new Error('Clipboard API is not available');
                }
                await navigator.clipboard.writeText(shareUrl);
                button.textContent = 'Copied!';
                button._copyTimeoutId = setTimeout(() => {
                    button.textContent = originalText;
                    button._copyTimeoutId = null;
                }, 1500);
            } catch (error) {
                if (button._copyTimeoutId) {
                    clearTimeout(button._copyTimeoutId);
                    button._copyTimeoutId = null;
                }
                button.textContent = originalText;
                this.handleError(error, 'Failed to create Share URL');
                alert('Failed to copy Share URL');
            } finally {
                button.disabled = false;
            }
        });
    }

    async createProfileShareUrl() {
        if (typeof CompressionStream !== 'function') {
            throw new Error('CompressionStream is not supported');
        }

        const compressed = await new Response(
            new Blob([this.editor.getValue()]).stream().pipeThrough(new CompressionStream('deflate-raw'))
        ).arrayBuffer();
        const here = new URL(window.location.href);
        // The asd --edit server shows only its file, so its Share URL opens the public editor.
        const url = window.ALPS_EDIT ? new URL(here.search, 'https://editor.app-state-diagram.com/') : here;
        url.hash = `profile=${this.uint8ArrayToBase64Url(new Uint8Array(compressed))}`;
        return url.toString();
    }

    async loadProfileFromFragment() {
        const encoded = this.getProfileFragment();
        if (!encoded || typeof DecompressionStream !== 'function') {
            return null;
        }

        try {
            const compressed = this.base64UrlToUint8Array(encoded);
            return await new Response(
                new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
            ).text();
        } catch {
            return null;
        }
    }

    getProfileFragment() {
        // asd --edit edits the file, never a profile carried in the URL
        if (window.ALPS_EDIT || !window.location.hash) return '';
        const params = new URLSearchParams(window.location.hash.substring(1));
        return params.get('profile') || '';
    }

    // `#profile=...` as Share URL writes it; `#profile` alone is a descriptor anchor
    isProfileFragment() {
        return /(?:^|&)profile=/.test(window.location.hash.substring(1));
    }

    base64UrlToUint8Array(value) {
        const remainder = value.length % 4;
        if (remainder === 1) {
            throw new Error('Invalid base64url');
        }
        const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - remainder) % 4);
        const binary = atob(padded);
        const bytes = new Uint8Array(binary.length);

        for (let i = 0; i < binary.length; i++) {
            bytes[i] = binary.charCodeAt(i);
        }

        return bytes;
    }

    uint8ArrayToBase64Url(bytes) {
        let binary = '';
        const chunkSize = 0x8000;
        for (let i = 0; i < bytes.length; i += chunkSize) {
            binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
        }

        return btoa(binary)
            .replace(/\+/g, '-')
            .replace(/\//g, '_')
            .replace(/=+$/g, '');
    }

    generateMermaid(content) {
        const EMOJI = {
            semantic: '⬜',
            safe: '🟩',
            unsafe: '🟥',
            idempotent: '🟨',
        };

        try {
            let alpsData;
            const fileType = this.detectFileType(content);

            if (fileType === 'JSON') {
                alpsData = JSON.parse(content);
            } else if (fileType === 'XML') {
                alpsData = this.parseXmlToAlps(content);
            } else {
                alert('Unknown file type');
                return null;
            }

            const descriptors = alpsData.alps?.descriptor || [];

            // Get all transition targets (rt values) - these are the actual states
            const transitions = descriptors.filter(d => d.type && d.rt);
            const rtTargets = new Set(transitions.map(t => t.rt.replace('#', '')));

            // States are descriptors that are referenced as rt targets
            let states = descriptors.filter(d => d.id && rtTargets.has(d.id));

            // If there are no transitions, include all semantic descriptors as states
            if (states.length === 0) {
                states = descriptors.filter(d => d.id && (!d.type || d.type === 'semantic'));
            }

            // Build a map of descriptor id to descriptor for quick lookup
            const descriptorMap = new Map();
            for (const d of descriptors) {
                if (d.id) {
                    descriptorMap.set(d.id, d);
                }
            }

            let mermaid = 'classDiagram\n';

            // Add class definitions for each state
            for (const state of states) {
                if (!state.id) continue;

                mermaid += `    class ${state.id} {\n`;

                // Get child descriptors and sort by type
                const children = this.getChildDescriptors(state, descriptorMap);
                const sorted = this.sortByType(children);

                for (const child of sorted) {
                    const emoji = EMOJI[child.type] || EMOJI.semantic;
                    mermaid += `        ${emoji} ${child.id}\n`;
                }

                mermaid += '    }\n';
            }

            mermaid += '\n';

            // Add transitions (edges)
            for (const trans of transitions) {
                if (!trans.id || !trans.rt) continue;

                const targetState = trans.rt.replace('#', '');
                const sourceStates = this.findSourceStatesForTransition(trans.id, descriptors);
                const emoji = EMOJI[trans.type] || EMOJI.semantic;

                for (const sourceState of sourceStates) {
                    if (sourceState !== 'UnknownState') {
                        mermaid += `    ${sourceState} --> ${targetState} : ${emoji} ${trans.id}\n`;
                    }
                }
            }

            return mermaid;
        } catch (error) {
            alert('Failed to generate Mermaid: ' + error.message);
            return null;
        }
    }

    parseXmlToAlps(xmlContent) {
        const parser = new DOMParser();
        const xmlDoc = parser.parseFromString(xmlContent, 'text/xml');

        const parseDescriptor = (element) => {
            const descriptor = {};
            if (element.getAttribute('id')) descriptor.id = element.getAttribute('id');
            if (element.getAttribute('href')) descriptor.href = element.getAttribute('href');
            if (element.getAttribute('type')) descriptor.type = element.getAttribute('type');
            if (element.getAttribute('rt')) descriptor.rt = element.getAttribute('rt');

            const childDescriptors = element.querySelectorAll(':scope > descriptor');
            if (childDescriptors.length > 0) {
                descriptor.descriptor = Array.from(childDescriptors).map(parseDescriptor);
            }

            return descriptor;
        };

        const alpsElement = xmlDoc.querySelector('alps');
        const descriptorElements = alpsElement?.querySelectorAll(':scope > descriptor') || [];

        return {
            alps: {
                descriptor: Array.from(descriptorElements).map(parseDescriptor)
            }
        };
    }

    getChildDescriptors(state, descriptorMap) {
        const children = [];

        if (!state.descriptor || !Array.isArray(state.descriptor)) {
            return children;
        }

        for (const child of state.descriptor) {
            let childId = child.href || child.id;
            if (childId?.startsWith('#')) {
                childId = childId.substring(1);
            }

            if (childId) {
                const resolved = descriptorMap.get(childId);
                children.push({
                    id: childId,
                    type: resolved?.type || child.type || 'semantic',
                });
            }
        }

        return children;
    }

    sortByType(descriptors) {
        const order = { semantic: 0, safe: 1, unsafe: 2, idempotent: 3 };
        return [...descriptors].sort((a, b) => {
            const aOrder = order[a.type] ?? 0;
            const bOrder = order[b.type] ?? 0;
            return aOrder - bOrder;
        });
    }

    findSourceStatesForTransition(transitionId, descriptors) {
        const sources = [];

        for (const desc of descriptors) {
            if (desc.descriptor && Array.isArray(desc.descriptor)) {
                const hasTransition = desc.descriptor.some(nested =>
                    nested.href === `#${transitionId}` || nested.id === transitionId
                );
                if (hasTransition && desc.id) {
                    sources.push(desc.id);
                }
            }
        }

        return sources.length > 0 ? sources : ['UnknownState'];
    }

    downloadFile(content, filename, mimeType) {
        const blob = new Blob([content], { type: mimeType });
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.URL.revokeObjectURL(url);
        this.debugLog(`Downloaded: ${filename}`);
    }

    closeDownloadMenu() {
        const menu = document.querySelector('.download-menu');
        if (menu) menu.removeAttribute('open');
    }

    debugLog(message) {
        if (this.isDebugMode) {
            const debugElement = document.getElementById('debug');
            debugElement.textContent += `${new Date().toISOString()}: ${message}\n`;
            debugElement.scrollTop = debugElement.scrollHeight;
        }
    }

    handleError(error, message) {
        console.error(message, error);
        this.debugLog(`${message}: ${error.message}`);
    }

    extractIdsFromContent(content) {
        const ids = [];
        const regex = this.detectFileType(content) === 'JSON' ? /"id"\s*:\s*"([^"]+)"/g : /id=["']([^"']+)["']/g;
        let match;
        while ((match = regex.exec(content)) !== null) {
            if (match[1]) ids.push(match[1]);
        }
        return ids;
    }

    hrefCompleter() {
        return {
            getCompletions: (editor, session, pos, prefix, callback) => {
                const cursorPosition = editor.getCursorPosition();
                const line = editor.session.getLine(cursorPosition.row);

                if (line[cursorPosition.column - 1] === '#' && line[cursorPosition.column - 2] === '"') {
                    const content = editor.getValue();
                    const suggestions = this.extractIdsFromContent(content);

                    callback(null, suggestions.map(word => ({ caption: word, value: word, meta: 'id' })));
                } else {
                    callback(null, []);
                }
            },
        };
    }

    alpsJsonCompleter() {
        const DESCRIPTOR_TYPES = ['safe', 'unsafe', 'idempotent'];
        return {
            getCompletions: (editor, session, pos, prefix, callback) => {
                const content = editor.getValue();
                if (!content) {
                    callback(null, [...this.SKELETON_SNIPPETS].sort((a, b) => {
                        return a.meta === 'JSON Skeleton' ? -1 : 1;
                    }));
                    return;
                }
                const ids = this.extractIdsFromContent(content);
                const dynamicHrefOptions = ids.join(',');

                const snippets = [
                    {
                        caption: 'Ontology',
                        snippet: `{"id":"\${1|${SEMANTIC_TERMS.join(',')}|}", "title": "\${2}"}`,
                        meta: 'id',
                    },
                    {
                        caption: 'Ontology',
                        snippet: `{"href": "#\${1|${dynamicHrefOptions}|}"}`,
                        meta: 'href',
                    },
                    {
                        caption: 'Taxonomy',
                        snippet: `{"id":"\${1|${SEMANTIC_TERMS.join(',')}|}", "title": "\${2}", "descriptor": [
    {"href": "#\${3|${dynamicHrefOptions}|}"}
]}`,
                    },
                    {
                        caption: 'Choreography',
                        snippet: `{"id":"\${1}", "title": "\${2}", "type": "\${3|${DESCRIPTOR_TYPES.join(
                            ','
                        )}|}", "rt": "#\${4|${dynamicHrefOptions}|}"}`,
                        meta: 'no-parameter',
                    },
                    {
                        caption: 'Choreography',
                        snippet: `{"id":"\${1}", "title": "\${2}", "type": "\${3|${DESCRIPTOR_TYPES.join(
                            ','
                        )}|}", "rt": "#\${4|${dynamicHrefOptions}|}", "descriptor": [
    {"href": "#\${5|${dynamicHrefOptions}|}"}
]}`,
                        meta: 'with-parameter',
                    },
                ];

                const completions = snippets.map((snippet, index) => ({
                    caption: snippet.caption,
                    snippet: snippet.snippet,
                    meta: snippet.meta,
                    type: 'snippet',
                    score: 1000 - index,
                }));
                callback(null, completions);
            },
        };
    }

    alpsXmlCompleter() {
        const DESCRIPTOR_TYPES = ['safe', 'unsafe', 'idempotent'];
        return {
            getCompletions: (editor, session, pos, prefix, callback) => {
                const content = editor.getValue();
                if (!content) {
                    callback(null, [...this.SKELETON_SNIPPETS].sort((a, b) => {
                        return a.meta === 'XML Skeleton' ? -1 : 1;
                    }));
                    return;
                }
                const ids = this.extractIdsFromContent(content);
                const dynamicHrefOptions = ids.join(',');


                const snippets = [
                    {
                        caption: 'Ontology',
                        snippet: `<descriptor id="\${1|${SEMANTIC_TERMS.join(',')}|}" title="\${2}"/>`,
                        meta: 'id',
                    },
                    {
                        caption: 'Ontology',
                        snippet: `<descriptor href="#\${1|${dynamicHrefOptions}|}"/>`,
                        meta: 'href',
                    },
                    {
                        caption: 'Taxonomy',
                        snippet: `<descriptor id="\${1|${SEMANTIC_TERMS.join(
                            ','
                        )}|}" title="\${2}">
    <descriptor href="#\${3|${dynamicHrefOptions}|}"/>
</descriptor>`,
                    },
                    {
                        caption: 'Choreography',
                        snippet: `<descriptor id="\${1|${SEMANTIC_TERMS.join(',')}|}" title="\${2}" type="\${3|${DESCRIPTOR_TYPES.join(
                            ','
                        )}|}" rt="#\${4|${dynamicHrefOptions}|}"/>`,
                        meta: 'no-parameter',
                    },
                    {
                        caption: 'Choreography',
                        snippet: `<descriptor id="\${1|${SEMANTIC_TERMS.join(',')}|}" title="\${2}" type="\${3|${DESCRIPTOR_TYPES.join(
                            ','
                        )}|}" rt="#\${4|${dynamicHrefOptions}|}">
    <descriptor href="#\${5|${dynamicHrefOptions}|}"/>
</descriptor>`,
                        meta: 'with-parameter',
                    },
                ];

                const completions = snippets.map((snippet, index) => ({
                    caption: snippet.caption,
                    snippet: snippet.snippet,
                    meta: snippet.meta,
                    type: 'snippet',
                    score: 1000 - index,
                }));
                callback(null, completions);
            },
        };
    }

    setupDiagramClickHandler() {
        // Listen for messages from iframe diagram
        window.addEventListener('message', (event) => {
            // Validate origin for defense-in-depth security (skip for local/blob URLs)
            const isLocalOrBlob = this.isLocalMode || event.origin === 'null';
            if (!isLocalOrBlob && event.origin !== window.location.origin) return;
            // Only the preview talks to the editor; an opaque origin alone could be any frame or window
            if (event.source !== document.getElementById('preview-frame')?.contentWindow) return;

            if (event.data && event.data.type === 'diagramStateChanged') {
                this.replaceSharedUrlState(event.data.state || {});
            }

            if (event.data && event.data.type === 'jumpToId') {
                const id = event.data.id;
                console.log('Jumping to ID:', id);
                this.replaceSharedUrlState({ hash: id });

                // In Preview mode, scroll to table row instead of editor
                const viewMode = document.getElementById('viewMode')?.value;
                if (viewMode === 'preview') {
                    const iframe = document.getElementById('preview-frame');
                    if (iframe?.contentWindow) {
                        iframe.contentWindow.postMessage({
                            type: 'scrollToDescriptor',
                            id: id
                        }, '*');
                    }
                } else {
                    this.jumpToId(id);
                }
            }
            // Handle F8 from iframe
            if (event.data && event.data.type === 'togglePreview') {
                this.togglePreviewMode();
            }
        });
    }

    jumpToId(id) {
        if (!this.editor || !id) return;

        // Search for id="searchId" in the editor content
        const searchTerm = `id="${id}"`;
        console.log('Searching for:', searchTerm);

        // Find the text first
        const range = this.editor.find(searchTerm, {
            backwards: false,
            wrap: true,
            caseSensitive: true,
            wholeWord: false,
            regExp: false
        });

        if (range) {
            // Get the line number where the match was found
            const lineNumber = range.start.row;

            // Select the entire line
            this.editor.selection.selectLine();

            console.log('Selected entire line:', lineNumber);
        }

        // Focus the editor after search
        this.editor.focus();
    }

    setupEditorSelectionHandler() {
        if (!this.editor) return;

        // Listen for selection changes in the editor
        this.editor.on('changeSelection', () => {
            const selectedText = this.editor.getSelectedText();
            if (selectedText) {
                console.log('Selected text:', selectedText);
                this.highlightInDiagram(selectedText);
            } else {
                // Clear highlights when no selection
                this.clearDiagramHighlights();
            }
        });
    }

    highlightInDiagram(selectedText) {
        // Send message to diagram iframe to highlight elements
        const previewFrame = document.getElementById('preview-frame');
        if (previewFrame && previewFrame.contentWindow) {
            previewFrame.contentWindow.postMessage({
                type: 'highlightElement',
                text: selectedText
            }, '*');
            console.log('Sent highlight message to diagram:', selectedText);
        }
    }

    clearDiagramHighlights() {
        // Send message to diagram iframe to clear highlights
        const previewFrame = document.getElementById('preview-frame');
        if (previewFrame && previewFrame.contentWindow) {
            previewFrame.contentWindow.postMessage({
                type: 'clearHighlights'
            }, '*');
        }
    }
}

new AlpsEditor();
