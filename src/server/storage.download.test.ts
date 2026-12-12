import { describe, expect, it } from "vitest";
import { contentDisposition, downloadFilename } from "./storage";

describe("download filenames", () => {
  it("adds the original file's extension to the lecturer's title", () => {
    expect(downloadFilename("Week 3 slides", "cls/uuid-slides.pdf")).toBe("Week 3 slides.pdf");
    expect(downloadFilename("notes.pdf", "cls/uuid-notes.pdf")).toBe("notes.pdf"); // no double extension
    expect(downloadFilename("   ", "cls/uuid-a.docx")).toBe("material.docx");
    expect(downloadFilename("Lecture", "cls/uuid-noext")).toBe("Lecture");
  });
});

describe("content-disposition", () => {
  it("asks the browser to save the file when it is an attachment", () => {
    expect(contentDisposition("attachment", "Slides.pdf")).toMatch(
      /^attachment; filename="Slides\.pdf"/,
    );
  });
  it("keeps header-breaking characters out and handles non-ASCII titles", () => {
    const h = contentDisposition("attachment", 'Bad"\r\nName/é.pdf');
    expect(h).not.toMatch(/[\r\n]/);
    expect(h).not.toContain('Bad"');
    expect(h).toContain("filename*=UTF-8''");
    expect(/^[\x20-\x7e]*$/.test(h)).toBe(true); // header is pure ASCII
  });
});
