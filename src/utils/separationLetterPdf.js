// Render only the approved letter article, never the dashboard or supporting evidence.
// A self-contained PDF avoids browser-dependent printing from an off-screen iframe.
// Canvas rendering keeps the browser's font fallback for employee names and other Unicode text.
const pageWidth = 794;
const pageHeight = 1123;
const ink = "#181818";
const green = "#17583b";
const muted = "#4b5a50";

function articleText(node) {
  if (node.nodeType === 3) return node.textContent || "";
  if (node.nodeName === "BR") return "\n";
  const content = Array.from(node.childNodes || [], articleText).join("");
  return node.nodeName === "STRONG" && node.parentNode?.classList?.contains("summary-dismissal-signature")
    ? "\n" + content + "\n" : content;
}

export function wrapLetterText(text, measure, width) {
  const lines = [];
  for (const paragraph of String(text).replace(/\r\n?/g, "\n").split("\n")) {
    let line = "";
    for (const word of paragraph.trim().split(/\s+/).filter(Boolean)) {
      const candidate = line ? line + " " + word : word;
      if (measure(candidate) <= width) {
        line = candidate;
        continue;
      }
      if (line) lines.push(line);
      line = "";
      // Even an unbroken reference or long word must never clip at the page edge.
      for (const char of Array.from(word)) {
        const next = line + char;
        if (line && measure(next) > width) {
          lines.push(line);
          line = char;
        } else line = next;
      }
    }
    lines.push(line);
  }
  return lines;
}

export async function buildSeparationLetterPdf(source, title, dependencies = {}) {
  const compact = dependencies.layout === "pension";
  // Pension letters use compact A4 spacing to keep the particulars and authorization together.
  // Other separation letters retain their existing spacing and safe multipage rendering.
  const margin = compact ? 52 : 76;
  const contentWidth = pageWidth - 2 * margin;
  const bottom = pageHeight - margin - 28;
  const documentRef = dependencies.documentRef || document;
  const createPdf = dependencies.createPdf || (async () => {
    const { jsPDF } = await import("jspdf");
    return new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true });
  });
  const logo = source.querySelector("header img");
  if (!logo) throw new Error("The approved letterhead is unavailable. Refresh and try again.");
  if (logo.decode) await logo.decode();
  if (!logo.naturalWidth || !logo.naturalHeight) {
    throw new Error("The approved letterhead has not loaded. Refresh and try again.");
  }

  const pdf = await createPdf();
  pdf.setProperties({ title: title || "Separation Letter", creator: "CHRiS" });
  const canvas = documentRef.createElement("canvas");
  const scale = 3;
  canvas.width = pageWidth * scale;
  canvas.height = pageHeight * scale;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Unable to prepare the letter PDF in this browser.");
  context.scale(scale, scale);
  let y = margin;
  let page = 0;

  function beginPage() {
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, pageWidth, pageHeight);
    context.textBaseline = "alphabetic";
    y = margin;
  }
  function finishPage() {
    context.strokeStyle = "#d4d8d3";
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(margin, pageHeight - margin - 14);
    context.lineTo(pageWidth - margin, pageHeight - margin - 14);
    context.stroke();
    context.font = "12px Arial, sans-serif";
    context.fillStyle = muted;
    context.fillText("Powered by CHRiS", margin, pageHeight - margin + 3);
    if (page++) pdf.addPage("a4", "portrait");
    pdf.addImage(canvas.toDataURL("image/png"), "PNG", 0, 0, 210, 297, undefined, "FAST");
  }
  function block(value, { size = 16, weight = "normal", color = ink, gap = compact ? 7 : 12, keepTogether = false } = {}) {
    const font = weight + " " + size + "px Arial, sans-serif";
    const lineHeight = Math.ceil(size * (compact ? 1.25 : 1.5));
    context.font = font;
    const lines = wrapLetterText(value, line => context.measureText(line).width, contentWidth);
    const total = lines.length * lineHeight;
    if (keepTogether && total <= bottom - margin && y + total > bottom) {
      finishPage();
      beginPage();
    }
    for (const line of lines) {
      if (y + lineHeight > bottom) {
        finishPage();
        beginPage();
      }
      context.font = font;
      context.fillStyle = color;
      context.fillText(line, margin, y + size);
      y += lineHeight;
    }
    y += gap;
  }

  beginPage();
  const fit = Math.min(115 / logo.naturalWidth, (compact ? 55 : 65) / logo.naturalHeight);
  const logoWidth = logo.naturalWidth * fit;
  const logoHeight = logo.naturalHeight * fit;
  context.drawImage(logo, margin, y, logoWidth, logoHeight);
  y += logoHeight + 5;
  const branch = articleText(source.querySelector("header"));
  if (branch.trim()) block(branch, { weight: "bold", color: green, gap: 5 });
  context.strokeStyle = green;
  context.lineWidth = 2;
  context.beginPath();
  context.moveTo(margin, y);
  context.lineTo(pageWidth - margin, y);
  context.stroke();
  y += compact ? 10 : 17;

  for (const element of source.children) {
    if (element.tagName === "HEADER" || element.tagName === "FOOTER") continue;
    const value = articleText(element);
    if (element.tagName === "H2") {
      block(value, { size: compact ? 19 : 21, weight: "bold", color: green, keepTogether: true });
    } else if (element.classList.contains("summary-dismissal-meta")) {
      block(value, { color: muted, keepTogether: true });
    } else if (element.tagName === "TABLE") {
      for (const row of element.querySelectorAll("tr")) {
        block(Array.from(row.children, cell => articleText(cell)).join(" — "), { size: 15, weight: row.parentElement?.tagName === "THEAD" ? "bold" : "normal", gap: compact ? 2 : 3, keepTogether: true });
      }
      y += compact ? 4 : 8;
    } else if (element.classList.contains("summary-dismissal-signature")) {
      const signature = element.querySelector?.("img.separation-signature-image");
      if (signature) {
        if (signature.decode) await signature.decode();
        if (!signature.naturalWidth || !signature.naturalHeight) throw new Error("The approved signature image has not loaded.");
        const ratio = Math.min(160 / signature.naturalWidth, 55 / signature.naturalHeight);
        const width = signature.naturalWidth * ratio;
        const height = signature.naturalHeight * ratio;
        const name = element.querySelector("strong");
        const lines = value.split("\n");
        const before = lines.slice(0, -2).join("\n");
        const after = [name?.textContent || lines.at(-2), lines.at(-1)].join("\n");
        // Measure the actual signature text rather than reserving a fixed 120px.
        // Keep the closing, image and signatory together without wasting page space.
        context.font = "normal 16px Arial, sans-serif";
        const signatureLineHeight = Math.ceil(16 * (compact ? 1.25 : 1.5));
        const signatureLines = [before, after].reduce((count, text) =>
          count + wrapLetterText(text, line => context.measureText(line).width, contentWidth).length, 0);
        const signatureHeight = signatureLines * signatureLineHeight + 4 + height + 6;
        if (y + (compact ? signatureHeight : Math.max(signatureHeight, 120 + height)) > bottom) {
          finishPage(); beginPage();
        }
        block(before, { gap: 4, keepTogether: true });
        context.drawImage(signature, margin, y, width, height);
        y += height + 6;
        block(after, { keepTogether: true });
      } else block(value, { keepTogether: true });
    } else {
      block(value);
    }
  }
  finishPage();
  canvas.width = canvas.height = 0;
  return pdf.output("blob");
}

export function downloadSeparationLetterPdf(blob, employeeNumber) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "Separation-Letter-" + String(employeeNumber || "employee").replace(/[^a-zA-Z0-9_-]/g, "_") + ".pdf";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // The browser needs time to resolve the download URL.
  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
}

