import { PptxViewer, RECOMMENDED_ZIP_LIMITS } from "@aiden0z/pptx-renderer";

import { runOfficeFrame, sendToApp } from "./frame-runtime";

let viewer: PptxViewer | null = null;
let container: HTMLElement | null = null;
let requestedZoom: number | null = null;

function fitScale() {
  return viewer && container && viewer.slideWidth > 0 ? container.clientWidth / viewer.slideWidth : 1;
}

function reportScale() {
  sendToApp({ type: "scale", scale: requestedZoom ?? fitScale() });
}

// The viewer measures zoom against the panel width, the app against the slide.
async function applyZoom() {
  if (!viewer) return;
  await viewer.setZoom(requestedZoom === null ? 100 : (requestedZoom / fitScale()) * 100);
  reportScale();
}

// Slide links call window.open, which the sandbox denies.
window.open = (url) => {
  if (url) sendToApp({ type: "link", url: String(url) });
  return null;
};

runOfficeFrame({
  async open(data, root, scroll) {
    root.style.padding = "12px";
    const slides = document.createElement("div");
    root.append(slides);
    container = slides;
    viewer = await PptxViewer.open(data, slides, {
      externalMedia: "block",
      pdfjs: false,
      zipLimits: RECOMMENDED_ZIP_LIMITS,
      scrollContainer: scroll,
      lazyMedia: true,
      lazySlides: true,
      listOptions: { windowed: true, initialSlides: 4, batchSize: 4 },
    });
    if (viewer.slideCount === 0) throw new Error("The presentation has no slides.");
    reportScale();
    let width = slides.clientWidth;
    new ResizeObserver(() => {
      if (slides.clientWidth === width) return;
      width = slides.clientWidth;
      if (requestedZoom === null) reportScale();
      else void applyZoom();
    }).observe(slides);
  },
  zoom(zoom) {
    requestedZoom = zoom;
    void applyZoom();
  },
});
