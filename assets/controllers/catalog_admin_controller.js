/* stimulusFetch: 'lazy' */
import { Controller } from '@hotwired/stimulus';
import * as pdfjs from 'pdfjs-dist';

export default class extends Controller {
    static targets = [
        'pdfInput',
        'pdfPageCounts',
        'pdfPageTitles',
        'pdfFileCount',
        'pdfStatus',
        'pdfSubmit',
        'pdfSelection',
        'pdfPreview',
        'imageInput',
        'imageStatus',
        'imageSubmit',
        'pagesHeading',
        'pageGrid',
        'pageCard',
        'reorderStatus',
        'contentsList',
        'contentsEntry',
        'contentsStatus',
    ];

    static values = {
        workerUrl: String,
        reorderUrl: String,
        reorderToken: String,
        contentsReorderUrl: String,
        contentsReorderToken: String,
    };

    connect() {
        pdfjs.GlobalWorkerOptions.workerSrc = this.workerUrlValue;
        this.pdfDocuments = new Map();
        this.inspectionId = 0;
        this.openLinkedSection();
        this.inspectPdf();
        this.inspectImages();
        this.renderExistingPdfPreviews();
    }

    disconnect() {
        this.finishPageDrag();
        this.inspectionId += 1;
        this.previewObserver?.disconnect();
        for (const entry of this.pdfDocuments.values()) {
            entry.loadingTask.destroy();
        }
        this.pdfDocuments.clear();
    }

    openLinkedSection() {
        const linked = document.getElementById(window.location.hash.slice(1));
        if (!this.element.contains(linked)) {
            return;
        }

        const details = linked.matches('details') ? linked : linked.querySelector('.admin-catalog-page-editor');
        if (details) {
            details.open = true;
        }
    }

    overFiles(event) {
        if (!event.dataTransfer.types.includes('Files')) {
            return;
        }

        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
        event.currentTarget.classList.add('is-over');
    }

    leaveFiles(event) {
        if (!event.currentTarget.contains(event.relatedTarget)) {
            event.currentTarget.classList.remove('is-over');
        }
    }

    dropFiles(event) {
        if (!event.dataTransfer.types.includes('Files')) {
            return;
        }

        event.preventDefault();
        event.currentTarget.classList.remove('is-over');
        if (event.dataTransfer.files.length > 0) {
            const input = event.currentTarget.querySelector('input[type="file"]');
            input.files = event.dataTransfer.files;
            input.dispatchEvent(new Event('change', { bubbles: true }));
        }
    }

    async inspectPdf() {
        const files = Array.from(this.pdfInputTarget.files);
        const inspectionId = ++this.inspectionId;
        this.pdfPageCountsTarget.value = '';
        this.pdfPageTitlesTarget.value = '';
        this.pdfFileCountTarget.value = String(files.length);
        this.pdfSelectionTarget.replaceChildren();
        this.pdfSelectionTarget.hidden = true;
        this.pdfStatusTarget.classList.remove('is-error');
        this.pdfSubmitTarget.disabled = true;

        if (files.length === 0) {
            this.pdfStatusTarget.textContent = '50 fichiers · 90 Mo et 200 pages par PDF';
            return;
        }
        if (files.length > 50) {
            this.pdfStatusTarget.textContent = 'Sélectionnez au maximum 50 PDF à la fois.';
            this.pdfStatusTarget.classList.add('is-error');
            return;
        }
        if (files.some((file) => file.size > 90 * 1024 * 1024 || (file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)))) {
            this.pdfStatusTarget.textContent = 'Choisissez des fichiers PDF de 90 Mo maximum.';
            this.pdfStatusTarget.classList.add('is-error');
            return;
        }

        this.pdfSelectionTarget.hidden = false;
        this.pdfStatusTarget.textContent = `Analyse de ${files.length} PDF…`;
        const pageCounts = Array(files.length).fill(0);
        const pageTitles = Array.from({ length: files.length }, () => []);
        const rows = files.map((file, index) => this.createPdfSelectionRow(file, index));
        let completed = 0;
        let cursor = 0;

        const analyzeNext = async () => {
            while (cursor < files.length) {
                const index = cursor++;
                const file = files[index];
                const row = rows[index];
                let loadingTask;

                try {
                    loadingTask = pdfjs.getDocument({ data: await file.arrayBuffer() });
                    const pdfDocument = await loadingTask.promise;
                    if (inspectionId !== this.inspectionId) {
                        return;
                    }

                    pageCounts[index] = pdfDocument.numPages;
                    if (pdfDocument.numPages > 200) {
                        row.detail.textContent = 'Ce PDF dépasse la limite de 200 pages.';
                        row.element.classList.add('has-error');
                        continue;
                    }
                    for (let number = 1; number <= pdfDocument.numPages; number += 1) {
                        if (inspectionId !== this.inspectionId) return;
                        try {
                            pageTitles[index].push(await this.extractPdfPageTitle(pdfDocument, number));
                        } catch {
                            pageTitles[index].push('');
                        }
                    }
                    await this.renderPdfPage(pdfDocument, 1, row.canvas, 150);
                    row.detail.textContent = `${pdfDocument.numPages} page${pdfDocument.numPages > 1 ? 's' : ''}`;
                    row.element.classList.add('is-ready');
                } catch {
                    row.detail.textContent = 'Analyse navigateur impossible · vérification à l’import';
                    row.element.classList.add('has-error');
                } finally {
                    if (loadingTask) {
                        try {
                            await loadingTask.destroy();
                        } catch {
                        }
                    }
                    ++completed;
                    if (inspectionId === this.inspectionId) {
                        this.pdfStatusTarget.textContent = `${completed} PDF analysé${completed > 1 ? 's' : ''} sur ${files.length}…`;
                    }
                }
            }
        };

        await Promise.all(Array.from({ length: Math.min(3, files.length) }, () => analyzeNext()));
        if (inspectionId !== this.inspectionId) {
            return;
        }

        if (pageCounts.some((count) => count > 200)) {
            this.pdfStatusTarget.textContent = 'Choisissez des PDF de 200 pages maximum.';
            this.pdfStatusTarget.classList.add('is-error');
            return;
        }

        this.pdfPageCountsTarget.value = JSON.stringify(pageCounts);
        this.pdfPageTitlesTarget.value = JSON.stringify(pageTitles);
        const filesLabel = `${files.length} PDF sélectionné${files.length > 1 ? 's' : ''}`;
        const totalPages = pageCounts.reduce((total, count) => total + count, 0);
        this.pdfStatusTarget.textContent = pageCounts.includes(0)
            ? `${filesLabel}. Le serveur vérifiera les PDF non reconnus.`
            : `${filesLabel} · ${totalPages} page${totalPages > 1 ? 's' : ''}.`;
        this.pdfSubmitTarget.disabled = false;
    }

    inspectImages() {
        const files = Array.from(this.imageInputTarget.files);
        this.imageStatusTarget.classList.remove('is-error');
        this.imageSubmitTarget.disabled = true;

        if (files.length === 0) {
            this.imageStatusTarget.textContent = 'JPG, PNG ou WebP · 15 Mo par image';
            return;
        }
        if (files.length > 50) {
            this.imageStatusTarget.textContent = 'Sélectionnez au maximum 50 images à la fois.';
            this.imageStatusTarget.classList.add('is-error');
            return;
        }
        if (files.some((file) => file.size > 15 * 1024 * 1024
            || (!/^image\/(jpeg|png|webp)$/.test(file.type) && !/\.(jpe?g|png|webp)$/i.test(file.name)))) {
            this.imageStatusTarget.textContent = 'Choisissez des images JPG, PNG ou WebP de 15 Mo maximum.';
            this.imageStatusTarget.classList.add('is-error');
            return;
        }

        this.imageStatusTarget.textContent = files.length === 1 ? files[0].name : `${files.length} images sélectionnées.`;
        this.imageSubmitTarget.disabled = false;
    }

    async extractPdfPageTitle(pdfDocument, pageNumber) {
        const page = await pdfDocument.getPage(pageNumber);
        const content = await page.getTextContent();
        const items = content.items.filter((item) => typeof item.str === 'string' && item.str.trim());
        const largestSize = Math.max(0, ...items.map((item) => Math.hypot(item.transform[2], item.transform[3])));
        const title = items
            .filter((item) => Math.hypot(item.transform[2], item.transform[3]) >= largestSize * 0.9)
            .map((item) => item.str.trim())
            .join(' ')
            .replace(/\s+/g, ' ')
            .replace(/\s*(['’ʼ])\s*/g, '$1')
            .trim();
        page.cleanup();

        return title.slice(0, 180);
    }

    createPdfSelectionRow(file, index) {
        const element = document.createElement('article');
        const canvas = document.createElement('canvas');
        const copy = document.createElement('span');
        const name = document.createElement('strong');
        const detail = document.createElement('small');
        const order = document.createElement('i');

        element.className = 'admin-catalog-pdf-item';
        name.textContent = file.name;
        detail.textContent = 'Analyse…';
        order.textContent = String(index + 1).padStart(2, '0');
        copy.append(name, detail);
        element.append(canvas, copy, order);
        this.pdfSelectionTarget.append(element);

        return { element, canvas, detail };
    }

    renderExistingPdfPreviews() {
        if (!this.hasPdfPreviewTarget) {
            return;
        }

        if ('IntersectionObserver' in window) {
            this.previewObserver = new IntersectionObserver((entries) => {
                for (const entry of entries) {
                    if (!entry.isIntersecting) {
                        continue;
                    }
                    this.previewObserver.unobserve(entry.target);
                    this.renderExistingPdfPreview(entry.target);
                }
            }, { rootMargin: '320px 0px' });
            this.pdfPreviewTargets.forEach((canvas) => this.previewObserver.observe(canvas));
            return;
        }

        this.pdfPreviewTargets.forEach((canvas) => this.renderExistingPdfPreview(canvas));
    }

    async renderExistingPdfPreview(canvas) {
        try {
            const source = canvas.dataset.pdfSource;
            const pdfDocument = await this.loadPdfDocument(source);
            await this.renderPdfPage(pdfDocument, Number(canvas.dataset.pdfPage) || 1, canvas, 620);
            canvas.classList.add('is-ready');
        } catch {
            canvas.classList.add('has-error');
        }
    }

    loadPdfDocument(source) {
        if (!this.pdfDocuments.has(source)) {
            const loadingTask = pdfjs.getDocument({ url: source });
            this.pdfDocuments.set(source, { loadingTask, promise: loadingTask.promise });
        }

        return this.pdfDocuments.get(source).promise;
    }

    async renderPdfPage(pdfDocument, pageNumber, canvas, maximumCssWidth) {
        const page = await pdfDocument.getPage(pageNumber);
        const initialViewport = page.getViewport({ scale: 1 });
        const availableWidth = canvas.parentElement?.clientWidth || maximumCssWidth;
        const cssWidth = Math.max(80, Math.min(maximumCssWidth, availableWidth));
        const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
        const viewport = page.getViewport({ scale: (cssWidth / initialViewport.width) * pixelRatio });
        const context = canvas.getContext('2d', { alpha: false });

        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        canvas.style.aspectRatio = `${initialViewport.width} / ${initialViewport.height}`;
        await page.render({ canvasContext: context, viewport }).promise;
        page.cleanup();
    }

    startContentsDrag(event) {
        if (this.isSavingContentsOrder) {
            event.preventDefault();
            return;
        }

        this.draggedContentsEntry = event.currentTarget.closest('[data-contents-key]');
        if (!this.draggedContentsEntry) {
            event.preventDefault();
            return;
        }

        this.originalContentsOrder = this.currentContentsKeys();
        this.draggedContentsEntry.classList.add('is-dragging');
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', this.draggedContentsEntry.dataset.contentsKey);
    }

    overContents(event) {
        if (!this.draggedContentsEntry) {
            return;
        }

        event.preventDefault();
        const target = event.currentTarget;
        if (target === this.draggedContentsEntry) {
            return;
        }

        const rect = target.getBoundingClientRect();
        const after = event.clientY > rect.top + (rect.height / 2)
            || (Math.abs(event.clientY - (rect.top + rect.height / 2)) < rect.height / 3 && event.clientX > rect.left + (rect.width / 2));
        this.contentsListTarget.insertBefore(this.draggedContentsEntry, after ? target.nextSibling : target);
        this.updateContentsPositions();
    }

    dropContents(event) {
        event.preventDefault();
    }

    async finishContentsDrag() {
        if (!this.draggedContentsEntry) {
            return;
        }

        this.draggedContentsEntry.classList.remove('is-dragging');
        this.draggedContentsEntry = null;
        if (this.originalContentsOrder.join(',') === this.currentContentsKeys().join(',')) {
            return;
        }

        this.isSavingContentsOrder = true;
        this.contentsStatusTarget.textContent = 'Enregistrement du nouvel ordre…';
        const body = new URLSearchParams();
        body.set('_token', this.contentsReorderTokenValue);
        this.currentContentsKeys().forEach((key) => body.append('contentsKeys[]', key));

        try {
            const response = await fetch(this.contentsReorderUrlValue, {
                method: 'POST',
                credentials: 'same-origin',
                headers: {
                    Accept: 'application/json',
                    'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
                    'X-Requested-With': 'XMLHttpRequest',
                },
                body,
            });
            if (!response.ok) {
                throw new Error('Unable to save contents order');
            }
            this.contentsStatusTarget.textContent = 'Ordre du sommaire enregistré.';
        } catch {
            const entriesByKey = new Map(this.contentsEntryTargets.map((entry) => [entry.dataset.contentsKey, entry]));
            this.originalContentsOrder.forEach((key) => this.contentsListTarget.append(entriesByKey.get(key)));
            this.updateContentsPositions();
            this.contentsStatusTarget.textContent = 'Ordre non enregistré · réessayez.';
        } finally {
            this.isSavingContentsOrder = false;
        }
    }

    currentContentsKeys() {
        return Array.from(this.contentsListTarget.querySelectorAll('[data-contents-key]'), (entry) => entry.dataset.contentsKey);
    }

    updateContentsPositions() {
        this.contentsListTarget.querySelectorAll('[data-contents-key]').forEach((entry, index) => {
            const badge = entry.querySelector(':scope > i');
            if (badge) {
                badge.textContent = String(index + 1).padStart(2, '0');
            }
        });
    }

    startPageDrag(event) {
        if (this.isSavingOrder) {
            event.preventDefault();
            return;
        }

        this.draggedCard = event.currentTarget.closest('[data-page-id]');
        if (!this.draggedCard) {
            event.preventDefault();
            return;
        }

        this.draggedCard.classList.add('is-dragging');
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', this.draggedCard.dataset.pageId);
    }

    trackPageDrag(event) {
        if (!this.draggedCard) {
            return;
        }

        const target = event.target.closest?.('[data-page-id]');
        this.markPageDrop(target, event.clientX, event.clientY);
        if (target) {
            event.preventDefault();
            event.dataTransfer.dropEffect = 'move';
        }

        this.pageDragPoint = { x: event.clientX, y: event.clientY };
        if (!this.pageScrollFrame) {
            this.pageScrollFrame = window.requestAnimationFrame(this.scrollWhileDraggingPage);
        }
    }

    scrollWhileDraggingPage = (time) => {
        this.pageScrollFrame = null;
        const elapsed = Math.min(32, time - (this.lastPageScrollTime ?? time - 16));
        this.lastPageScrollTime = null;
        if (!this.pageDragPoint) {
            return;
        }

        const { x, y } = this.pageDragPoint;
        const height = window.innerHeight;
        const band = Math.min(200, height / 4);
        const upward = Math.max(0, band - y);
        const downward = Math.max(0, y - (height - band));
        const direction = (downward - upward) / band;
        if (direction === 0) {
            return;
        }

        const gridBounds = this.pageGridTarget.getBoundingClientRect();
        const remaining = direction < 0
            ? this.pagesHeadingTarget.getBoundingClientRect().bottom + 8 - gridBounds.top
            : gridBounds.bottom - height + 24;
        if (remaining < 1) {
            return;
        }

        const step = Math.max(1, (4 + 20 * Math.abs(direction)) * elapsed / 16);
        const scrollStart = window.scrollY;
        window.scrollBy({ top: Math.min(remaining, step) * Math.sign(direction), behavior: 'instant' });
        if (window.scrollY === scrollStart) {
            return;
        }

        this.markPageDrop(document.elementFromPoint(x, y)?.closest('[data-page-id]'), x, y);
        this.lastPageScrollTime = time;
        this.pageScrollFrame = window.requestAnimationFrame(this.scrollWhileDraggingPage);
    };

    leavePageDragViewport(event) {
        if (this.draggedCard && !event.relatedTarget
            && (event.clientX <= 0 || event.clientX >= window.innerWidth || event.clientY <= 0 || event.clientY >= window.innerHeight)) {
            this.clearPageDrop();
            this.stopPageAutoScroll();
        }
    }

    stopPageAutoScroll() {
        window.cancelAnimationFrame(this.pageScrollFrame ?? 0);
        this.pageScrollFrame = null;
        this.lastPageScrollTime = null;
        this.pageDragPoint = null;
    }

    markPageDrop(target, x, y) {
        if (!target || target === this.draggedCard) {
            this.clearPageDrop();
            return;
        }

        if (target !== this.dropCard) {
            this.clearPageDrop();
            this.dropCard = target;
        }

        const rect = target.getBoundingClientRect();
        const horizontal = window.getComputedStyle(this.pageGridTarget).gridTemplateColumns.includes(' ');
        if (horizontal) {
            target.dataset.dropSide = x > rect.left + rect.width / 2 ? 'right' : 'left';
        } else {
            target.dataset.dropSide = y > rect.top + rect.height / 2 ? 'bottom' : 'top';
        }

        return target.dataset.dropSide;
    }

    dropPage(event) {
        if (!this.draggedCard) {
            return;
        }

        event.preventDefault();
        const target = event.target.closest?.('[data-page-id]');
        const card = this.draggedCard;
        const side = this.markPageDrop(target, event.clientX, event.clientY);
        this.finishPageDrag();
        if (side) {
            this.placePage(card, target, side === 'right' || side === 'bottom');
        }
    }

    clearPageDrop() {
        if (this.dropCard) {
            delete this.dropCard.dataset.dropSide;
            this.dropCard = null;
        }
    }

    finishPageDrag() {
        this.stopPageAutoScroll();
        this.clearPageDrop();
        this.draggedCard?.classList.remove('is-dragging');
        this.draggedCard = null;
    }

    movePage(event) {
        event.preventDefault();
        if (this.isSavingOrder || this.draggedCard) {
            return;
        }

        const card = event.currentTarget.closest('[data-page-id]');
        const after = event.params.direction === 'down';
        const target = after ? card.nextElementSibling : card.previousElementSibling;
        if (target) {
            this.placePage(card, target, after);
        }
    }

    async placePage(card, target, after) {
        const nextCard = after ? target.nextElementSibling : target;
        if (nextCard === card || nextCard === card.nextElementSibling) {
            return;
        }

        const originalOrder = this.pageCardTargets;
        const focusedElement = card.contains(document.activeElement) ? document.activeElement : null;
        this.pageGridTarget.insertBefore(card, nextCard);
        this.updateDisplayedPositions();
        if (focusedElement?.disabled) {
            card.querySelector('[data-page-move]:not(:disabled)').focus();
        } else {
            focusedElement?.focus();
        }

        this.isSavingOrder = true;
        this.reorderStatusTarget.classList.remove('is-error');
        this.reorderStatusTarget.textContent = 'Enregistrement du nouvel ordre…';
        let failureMessage = 'L’ordre n’a pas été enregistré. Réessayez.';

        try {
            const response = await fetch(this.reorderUrlValue, {
                method: 'POST',
                credentials: 'same-origin',
                headers: {
                    Accept: 'application/json',
                    'Content-Type': 'application/json',
                    'X-Requested-With': 'XMLHttpRequest',
                },
                body: JSON.stringify({
                    _token: this.reorderTokenValue,
                    pageIds: this.pageCardTargets.map((page) => page.dataset.pageId),
                }),
            });
            const result = await response.json();
            if (!response.ok || !result.ok) {
                failureMessage = result.message || failureMessage;
                throw new Error('Unable to save page order');
            }
            this.reorderStatusTarget.textContent = 'Ordre enregistré.';
        } catch {
            const activeElement = document.activeElement;
            this.pageGridTarget.append(...originalOrder);
            this.updateDisplayedPositions();
            if (this.pageGridTarget.contains(activeElement) && !activeElement.disabled) {
                activeElement.focus({ preventScroll: true });
            }
            this.reorderStatusTarget.classList.add('is-error');
            this.reorderStatusTarget.textContent = failureMessage;
        } finally {
            this.isSavingOrder = false;
        }
    }

    updateDisplayedPositions() {
        const cards = this.pageCardTargets;
        cards.forEach((card, index) => {
            card.querySelector('[data-page-position]').textContent = String(index + 1).padStart(2, '0');
            card.querySelector('[data-page-move="up"]').disabled = index === 0;
            card.querySelector('[data-page-move="down"]').disabled = index === cards.length - 1;
        });
    }
}
