// Preview, print and PDF use the same A4 images. Keep one drawing canvas per job.
const openActivityReport = (() => {
  const byId = id => document.getElementById(id);
  const preview = byId("activityPreview");
  const pages = byId("reportPages");
  const status = byId("reportStatus");
  const make = byId("makePdf");
  const save = byId("savePdf");
  const share = byId("sharePdf");
  const print = byId("reportPrint");
  let active;

  function close() {
    if (!active) return;
    for (const url of active.urls) URL.revokeObjectURL(url);
    active = null;
    pages.replaceChildren();
    preview.hidden = true;
    document.body.classList.remove("report-open");
    save.removeAttribute("href");
    byId("openPrintDialogButton").focus({ preventScroll: true });
  }
  byId("reportBack").onclick = close;
  preview.onkeydown = e => { if (e.key === "Escape") close(); };
  print.onclick = async () => {
    const job = active;
    print.disabled = true;
    try {
      const images = Array.from(pages.querySelectorAll("img"));
      if (images.some(image => !image.complete)) {
        status.textContent = "印刷用の画像を準備中…";
        for (const image of images) {
          if (job !== active) return;
          image.loading = "eager";
          if (!image.complete) await image.decode();
        }
      }
      if (active !== job) return;
      if (images.some(image => !image.naturalWidth)) throw new Error("Missing page");
      status.textContent = job.summary;
      window.print();
    } catch {
      if (active === job) status.textContent = "印刷できませんでした。PDF作成をお試しください。";
    } finally {
      if (active === job) print.disabled = false;
    }
  };

  make.onclick = () => {
    try {
      const file = new File([assembleReportPages(active.images)], active.name, { type: "application/pdf" });
      active.file = file;
      save.href = URL.createObjectURL(file);
      active.urls.push(save.href);
      save.download = file.name;
      make.hidden = true;
      save.hidden = false;
      share.hidden = !(navigator.share && navigator.canShare?.({ files: [file] }));
    } catch {
      status.textContent = "PDFを作成できませんでした。期間を短くしてお試しください。";
    }
  };
  share.onclick = async () => {
    const job = active;
    try {
      await navigator.share({ files: [job.file] });
    } catch (error) {
      if (job === active && error.name !== "AbortError") {
        status.textContent = "共有できませんでした。「PDFを保存」をお試しください。";
      }
    }
  };

  return async (days, includeMemo) => {
    const job = { images: [], urls: [], name: "activity-" + days[0] + "_" + days[days.length - 1] + ".pdf" };
    active = job;
    make.hidden = false;
    print.disabled = make.disabled = save.hidden = share.hidden = true;
    document.body.classList.add("report-open");
    preview.hidden = false;
    preview.scrollTop = 0;
    byId("reportBack").focus();
    const canvas = document.createElement("canvas");
    canvas.width = 1588;
    canvas.height = 2246;
    try {
      const ctx = canvas.getContext("2d");
      ctx.scale(2, 2);
      const groups = new Map(days.map(day => [day, []]));
      for (const record of getSortedRecords()) groups.get(record.date)?.push(record);
      for (const [day, items] of groups) {
        status.textContent = day + " を準備中…";
        const memo = includeMemo ? dailyMemos[day] || "メモなし" : "";
        const sheets = layoutActivityDay(ctx, items, memo);
        const svg = buildDailyGraphSvg(items).replace("<svg",
          '<svg xmlns="http://www.w3.org/2000/svg" width="1500" height="410" font-size="12"');
        const graph = new Image();
        graph.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
        await graph.decode();
        for (const [i, sheet] of sheets.entries()) {
          if (job !== active) return;
          drawActivityPage(ctx, day, graph, sheet, i + 1, sheets.length);
          const jpeg = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", .93));
          if (job !== active) return;
          if (!jpeg) throw new Error("PDF image encoding failed");
          job.images.push(jpeg);
          const image = new Image(1588, 2246);
          image.loading = "lazy";
          image.alt = day + " 活動記録表 " + (i + 1) + "/" + sheets.length;
          image.src = URL.createObjectURL(jpeg);
          job.urls.push(image.src);
          pages.append(image);
        }
      }
      job.summary = job.images.length + "ページ ・ " + (includeMemo ? "メモあり" : "メモなし");
      status.textContent = job.summary;
      make.disabled = print.disabled = false;
    } catch (error) {
      if (active !== job) return;
      console.error(error);
      pages.replaceChildren();
      status.textContent = "プレビューを作成できませんでした。戻って期間を短くしてください。";
    } finally {
      canvas.width = canvas.height = 0;
    }
  };
})();

function layoutActivityDay(ctx, records, memo) {
  ctx.font = "14px sans-serif";
  function wrap(value, width) {
    const lines = [];
    let line = "";
    for (const ch of String(value).replace(/\r\n?/g, "\n")) {
      if (ch === "\n" || ctx.measureText(line + ch).width > width) {
        lines.push(line);
        line = "";
      }
      if (ch !== "\n") line += ch;
    }
    lines.push(line);
    return lines;
  }
  const sheets = [];
  let column;
  let y;
  function advance() {
    if (!column || column === sheets[sheets.length - 1].right) {
      sheets.push({ left: [], right: [], memo: [] });
      column = sheets[sheets.length - 1].left;
    } else {
      column = sheets[sheets.length - 1].right;
    }
    y = 296;
  }
  advance();
  // Keep a normal record together. Repeat its time when it spans columns.
  const limit = memo ? 936 : 1080;
  for (const record of records) {
    const lines = wrap(record.activity, 277);
    let offset = 0;
    while (offset < lines.length) {
      const height = Math.min(lines.length - offset, Math.floor((limit - 296 - 12) / 19)) * 19 + 12;
      if (column.length >= 20 || y + height > limit) advance();
      const part = lines.slice(offset, offset + Math.floor((limit - y - 12) / 19));
      column.push({ record, y, lines: part });
      offset += part.length;
      y += part.length * 19 + 12;
    }
  }
  if (memo) {
    const lines = wrap(memo, 700);
    for (let i = 0; i < lines.length; i += 6) {
      const index = i / 6;
      if (!sheets[index]) sheets.push({ left: [], right: [] });
      sheets[index].memo = lines.slice(i, i + 6);
    }
  }
  return sheets;
}

function drawActivityPage(ctx, day, graph, sheet, page, total) {
  const green = "#225744";
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, 794, 1123);
  ctx.fillStyle = green;
  ctx.font = "bold 23px sans-serif";
  ctx.fillText("活動記録表", 32, 46);
  ctx.font = "16px sans-serif";
  ctx.fillText(day.replaceAll("-", "/"), 185, 45);
  ctx.fillText(page + " / " + total, 690, 45);
  ctx.drawImage(graph, 32, 60, 730, 200);
  [sheet.left, sheet.right].forEach((column, index) => {
    const x = 32 + index * 372;
    ctx.fillStyle = green;
    ctx.fillRect(x, 265, 358, 29);
    ctx.fillStyle = "white";
    ctx.font = "bold 13px sans-serif";
    ctx.fillText("時刻", x + 7, 284);
    ctx.fillText("気分", x + 49, 284);
    ctx.fillText("活動内容", x + 79, 284);
    ctx.font = "14px sans-serif";
    if (!index && !column.length && page === 1) {
      ctx.fillStyle = green;
      ctx.fillText("記録なし", x + 7, 321);
    }
    column.forEach(({ record, y, lines }, i) => {
      ctx.fillStyle = i % 2 ? "#fff" : "#eef6f3";
      ctx.fillRect(x, y, 358, lines.length * 19 + 12);
      ctx.fillStyle = "#162f2b";
      ctx.fillText(record.time, x + 4, y + 20, 42);
      ctx.fillText(formatMood(Number(record.mood)), x + 50, y + 20, 26);
      lines.forEach((line, n) => ctx.fillText(line, x + 79, y + 20 + 19 * n));
    });
  });
  if (sheet.memo.length) {
    ctx.fillStyle = "#eef6f3";
    ctx.fillRect(32, 943, 730, 150);
    ctx.fillStyle = green;
    ctx.font = "bold 14px sans-serif";
    ctx.fillText(page === 1 ? "メモ" : "メモ（続き）", 45, 964);
    ctx.font = "14px sans-serif";
    sheet.memo.forEach((line, n) => ctx.fillText(line, 45, 985 + 19 * n));
  }
}

// One JPEG image per page. Count binary stream bytes, including all line breaks.
function assembleReportPages(pages) {
    const parts = [];
    const offsets = [0];
    let position = 0;
    function append(data) {
        parts.push(data);
        position += typeof data === "string" ? data.length : data.size;
    }
    function object(id, body, stream) {
        offsets[id] = position;
        append(id + " 0 obj\n<<" + body);
        if (stream) {
            append(" /Length " + stream.size + ">>\nstream\n");
            append(stream);
            append("\nendstream");
        } else append(">>");
        append("\nendobj\n");
    }
    append("%PDF-1.4\n");
    object(1, "/Type /Catalog /Pages 2 0 R");
    const kids = pages.map((_, i) => (3 + i * 3) + " 0 R").join(" ");
    object(2, "/Type /Pages /Kids [" + kids + "] /Count " + pages.length);
    pages.forEach((image, i) => {
        const id = 3 + i * 3;
        object(id, "/Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] " +
            "/Resources << /XObject << /Img " + (id + 1) + " 0 R >> >> /Contents " + (id + 2) + " 0 R");
        object(id + 1, "/Type /XObject /Subtype /Image /Width 1588 /Height 2246 " +
            "/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode", image);
        object(id + 2, "", new Blob(["q 595.28 0 0 841.89 0 0 cm /Img Do Q"]));
    });
    const xref = position;
    append("xref\n0 " + offsets.length + "\n0000000000 65535 f \n");
    for (const offset of offsets.slice(1)) append(String(offset).padStart(10, "0") + " 00000 n \n");
    append("trailer\n<< /Size " + offsets.length + " /Root 1 0 R >>\nstartxref\n" + xref + "\n%%EOF\n");
    return new Blob(parts, { type: "application/pdf" });
}
