package io.careerpilot.service;

import io.careerpilot.model.Models.*;
import io.careerpilot.service.LatexEscape.Mode;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Generates ATS-safe monochrome HTML (for browser window.print() PDF)
 * and compilable LaTeX (.tex) using clean single-column templates adapted
 * from career-ops (MIT).
 */
@Service
public class CvExportService {

    private static final Pattern BOLD_SEGMENT = Pattern.compile("\\*\\*([^*]+)\\*\\*");

    public String renderHtml(TailoredCV cv) {
        StringBuilder html = new StringBuilder();
        html.append("""
                <!DOCTYPE html>
                <html lang="en">
                <head>
                  <meta charset="UTF-8" />
                  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
                  <title>%s - Tailored CV</title>
                  <style>
                    @page { size: letter; margin: 0.42in 0.48in; }
                    * { box-sizing: border-box; margin: 0; padding: 0; }
                    body {
                      font-family: Georgia, "Times New Roman", Times, serif;
                      font-size: 10.5px;
                      line-height: 1.38;
                      color: #000000;
                      background: #ffffff;
                      font-variant-ligatures: none;
                      font-feature-settings: "liga" 0, "clig" 0;
                    }
                    .toolbar {
                      position: sticky; top: 0; z-index: 10;
                      display: flex; align-items: center; justify-content: space-between;
                      padding: 10px 16px; background: #0f172a; color: #f8fafc;
                      font-family: system-ui, -apple-system, sans-serif; font-size: 12px;
                    }
                    .toolbar button {
                      background: #4f46e5; color: #ffffff; border: 0; border-radius: 6px;
                      padding: 6px 12px; font-weight: 600; cursor: pointer;
                    }
                    @media print {
                      .toolbar { display: none !important; }
                      .page { margin: 0; max-width: none; padding: 0; }
                    }
                    .page { max-width: 790px; margin: 18px auto 32px; padding: 0 12px; }
                    .header { text-align: center; margin-bottom: 8px; }
                    .name { font-size: 21px; font-weight: 700; letter-spacing: 0.01em; margin-bottom: 3px; }
                    .contact-row { font-size: 10px; display: flex; flex-wrap: wrap; justify-content: center; }
                    .contact-row a { color: #000000; text-decoration: underline; }
                    .contact-row > *:not(:last-child)::after { content: "\\00a0|"; margin-inline: 4px; }
                    .section { margin-bottom: 8px; }
                    .section-title {
                      font-size: 11px; font-weight: 400; text-transform: uppercase;
                      letter-spacing: 0.04em; border-bottom: 0.8px solid #000000;
                      padding-bottom: 1px; margin-bottom: 4px;
                    }
                    .job, .edu-item, .project, .header { break-inside: avoid; }
                    .section-title { break-after: avoid; }
                    .job {
                      display: grid; grid-template-columns: minmax(0, 1fr) auto;
                      column-gap: 10px; align-items: baseline; margin-bottom: 7px;
                    }
                    .job-header { grid-column: 1 / -1; display: flex; justify-content: space-between; align-items: baseline; gap: 10px; }
                    .job-company { font-size: 11.5px; font-weight: 700; }
                    .job-period { font-size: 10.5px; white-space: nowrap; }
                    .job-role { grid-column: 1; grid-row: 2; font-size: 10.5px; font-style: italic; }
                    .job-location { grid-column: 2; grid-row: 2; font-size: 10.5px; font-style: italic; text-align: end; }
                    ul { grid-column: 1 / -1; margin-top: 2px; padding-left: 15px; }
                    li { margin-bottom: 1.5px; padding-left: 1px; }
                    .project { margin-bottom: 5px; }
                    .project-header { display: flex; justify-content: space-between; align-items: baseline; gap: 10px; }
                    .project-title { font-size: 10.5px; font-weight: 700; }
                    .project-tech { font-size: 10px; font-style: italic; font-weight: 400; }
                    .edu-item { margin-bottom: 4px; }
                    .edu-header { display: flex; justify-content: space-between; align-items: baseline; gap: 10px; }
                    .edu-title { font-weight: 700; }
                    .edu-org { font-style: italic; }
                    .skill-item { margin-bottom: 2px; }
                    .skill-category { font-weight: 700; }
                  </style>
                </head>
                <body>
                  <div class="toolbar">
                    <span>CareerPilot ATS Print Preview — Target: %s (%s)</span>
                    <button onclick="window.print()">Save as PDF / Print</button>
                  </div>
                  <main class="page">
                """.formatted(
                escapeHtml(nonBlank(cv.fullName(), "Candidate")),
                escapeHtml(nonBlank(cv.targetRole(), "Role")),
                escapeHtml(nonBlank(cv.targetCompany(), "Company"))
        ));

        // Header + contacts
        html.append("<header class=\"header\">\n");
        html.append("  <h1 class=\"name\">").append(escapeHtml(nonBlank(cv.fullName(), "Candidate Name"))).append("</h1>\n");
        html.append("  <div class=\"contact-row\">\n");
        for (String itemHtml : buildHtmlContactItems(cv)) {
            html.append("    <span>").append(itemHtml).append("</span>\n");
        }
        html.append("  </div>\n</header>\n");

        // Summary
        if (hasText(cv.summary())) {
            html.append("<section class=\"section\">\n");
            html.append("  <h2 class=\"section-title\">Summary</h2>\n");
            html.append("  <p>").append(formatHtmlInline(cv.summary())).append("</p>\n");
            html.append("</section>\n");
        }

        // Experience
        if (cv.experience() != null && !cv.experience().isEmpty()) {
            html.append("<section class=\"section\">\n  <h2 class=\"section-title\">Experience</h2>\n");
            for (WorkExperience exp : cv.experience()) {
                html.append("  <article class=\"job\">\n");
                html.append("    <div class=\"job-header\">\n");
                html.append("      <span class=\"job-company\">").append(escapeHtml(nonBlank(exp.company(), ""))).append("</span>\n");
                html.append("      <span class=\"job-period\">").append(escapeHtml(nonBlank(exp.dates(), ""))).append("</span>\n");
                html.append("    </div>\n");
                html.append("    <span class=\"job-role\">").append(escapeHtml(nonBlank(exp.role(), ""))).append("</span>\n");
                html.append("    <span class=\"job-location\">").append(escapeHtml(nonBlank(exp.location(), ""))).append("</span>\n");
                if (exp.bullets() != null && !exp.bullets().isEmpty()) {
                    html.append("    <ul>\n");
                    for (String b : exp.bullets()) {
                        if (hasText(b)) {
                            html.append("      <li>").append(formatHtmlInline(b)).append("</li>\n");
                        }
                    }
                    html.append("    </ul>\n");
                }
                html.append("  </article>\n");
            }
            html.append("</section>\n");
        }

        // Projects
        if (cv.projects() != null && !cv.projects().isEmpty()) {
            html.append("<section class=\"section\">\n  <h2 class=\"section-title\">Projects</h2>\n");
            for (ProjectEntry proj : cv.projects()) {
                html.append("  <article class=\"project\">\n");
                html.append("    <div class=\"project-header\">\n");
                html.append("      <span class=\"project-title\">").append(escapeHtml(nonBlank(proj.name(), "")));
                if (proj.tech() != null && !proj.tech().isEmpty()) {
                    html.append(" <span class=\"project-tech\">| ").append(escapeHtml(String.join(", ", proj.tech()))).append("</span>");
                }
                html.append("</span>\n");
                html.append("    </div>\n");
                if (hasText(proj.description())) {
                    html.append("    <p>").append(formatHtmlInline(proj.description())).append("</p>\n");
                }
                if (proj.bullets() != null && !proj.bullets().isEmpty()) {
                    html.append("    <ul>\n");
                    for (String b : proj.bullets()) {
                        if (hasText(b)) {
                            html.append("      <li>").append(formatHtmlInline(b)).append("</li>\n");
                        }
                    }
                    html.append("    </ul>\n");
                }
                html.append("  </article>\n");
            }
            html.append("</section>\n");
        }

        // Education
        if (cv.education() != null && !cv.education().isEmpty()) {
            html.append("<section class=\"section\">\n  <h2 class=\"section-title\">Education</h2>\n");
            for (EducationEntry ed : cv.education()) {
                html.append("  <div class=\"edu-item\">\n");
                html.append("    <div class=\"edu-header\">\n");
                html.append("      <span><span class=\"edu-title\">").append(escapeHtml(nonBlank(ed.institution(), "")))
                        .append("</span> — <span class=\"edu-org\">").append(escapeHtml(nonBlank(ed.degree(), "")))
                        .append("</span></span>\n");
                html.append("      <span>").append(escapeHtml(nonBlank(ed.dates(), ""))).append("</span>\n");
                html.append("    </div>\n");
                if (hasText(ed.coursework())) {
                    html.append("    <p>").append(escapeHtml(ed.coursework())).append("</p>\n");
                }
                html.append("  </div>\n");
            }
            html.append("</section>\n");
        }

        // Skills
        if (cv.skills() != null && !cv.skills().isEmpty()) {
            html.append("<section class=\"section\">\n  <h2 class=\"section-title\">Technical Skills</h2>\n");
            for (SkillGroup sg : cv.skills()) {
                if (sg.items() == null || sg.items().isEmpty()) continue;
                html.append("  <p class=\"skill-item\"><span class=\"skill-category\">")
                        .append(escapeHtml(nonBlank(sg.category(), "Skills"))).append(":</span> ")
                        .append(escapeHtml(String.join(", ", sg.items()))).append("</p>\n");
            }
            html.append("</section>\n");
        }

        html.append("</main>\n</body>\n</html>\n");
        return html.toString();
    }

    /**
     * Renders compilable single-column Jake's Resume LaTeX using CareerPilot's
     * deterministic LatexEscape utility (adapted from career-ops MIT template).
     */
    public String renderLatex(TailoredCV cv) {
        StringBuilder tex = new StringBuilder();
        tex.append("""
                % Generated by CareerPilot (template adapted from career-ops / Jake Gutierrez MIT)
                \\documentclass[letterpaper,11pt]{article}
                \\usepackage{latexsym}
                \\usepackage[empty]{fullpage}
                \\usepackage{titlesec}
                \\usepackage{marvosym}
                \\usepackage[usenames,dvipsnames]{color}
                \\usepackage{enumitem}
                \\usepackage[hidelinks]{hyperref}
                \\usepackage{fancyhdr}
                \\usepackage[english]{babel}
                \\usepackage{tabularx}
                \\usepackage[T1]{fontenc}
                \\usepackage{lmodern}
                \\input{glyphtounicode}
                \\pagestyle{fancy}
                \\fancyhf{}
                \\fancyfoot{}
                \\renewcommand{\\headrulewidth}{0pt}
                \\renewcommand{\\footrulewidth}{0pt}
                \\addtolength{\\oddsidemargin}{-0.5in}
                \\addtolength{\\evensidemargin}{-0.5in}
                \\addtolength{\\textwidth}{1in}
                \\addtolength{\\topmargin}{-.55in}
                \\addtolength{\\textheight}{1.1in}
                \\urlstyle{same}
                \\raggedbottom
                \\raggedright
                \\setlength{\\tabcolsep}{0in}
                \\titleformat{\\section}{\\vspace{-4pt}\\scshape\\raggedright\\large}{}{0em}{}[\\color{black}\\titlerule \\vspace{-5pt}]
                \\pdfgentounicode=1
                \\newcommand{\\resumeItem}[1]{\\item\\small{{#1 \\vspace{-2pt}}}}
                \\newcommand{\\resumeSubheading}[4]{
                  \\vspace{-2pt}\\item
                    \\begin{tabular*}{0.97\\textwidth}[t]{l@{\\extracolsep{\\fill}}r}
                      \\textbf{#1} & #2 \\\\
                      \\textit{\\small#3} & \\textit{\\small #4} \\\\
                    \\end{tabular*}\\vspace{-7pt}
                }
                \\newcommand{\\resumeProjectHeading}[2]{
                    \\item
                    \\begin{tabular*}{0.97\\textwidth}{l@{\\extracolsep{\\fill}}r}
                      \\small#1 & #2 \\\\
                    \\end{tabular*}\\vspace{-7pt}
                }
                \\newcommand{\\resumeSubHeadingListStart}{\\begin{itemize}[leftmargin=0.15in, label={}]}
                \\newcommand{\\resumeSubHeadingListEnd}{\\end{itemize}}
                \\newcommand{\\resumeItemListStart}{\\begin{itemize}}
                \\newcommand{\\resumeItemListEnd}{\\end{itemize}\\vspace{-5pt}}

                \\begin{document}
                """);

        // Header
        tex.append("\\begin{center}\n");
        tex.append("  \\textbf{\\Huge \\scshape ").append(LatexEscape.escape(nonBlank(cv.fullName(), "Candidate Name"))).append("} \\\\ \\vspace{2pt}\n");
        tex.append("  \\small ").append(String.join(" $|$ ", buildLatexContactParts(cv))).append("\n");
        tex.append("\\end{center}\n\n");

        // Summary
        if (hasText(cv.summary())) {
            tex.append("\\section{Summary}\n");
            tex.append("\\small{").append(LatexEscape.escape(cv.summary())).append("}\n\n");
        }

        // Experience
        if (cv.experience() != null && !cv.experience().isEmpty()) {
            tex.append("\\section{Experience}\n\\resumeSubHeadingListStart\n");
            for (WorkExperience exp : cv.experience()) {
                tex.append("  \\resumeSubheading\n")
                        .append("    {").append(LatexEscape.escape(nonBlank(exp.role(), ""))).append("}")
                        .append("{").append(LatexEscape.escape(nonBlank(exp.dates(), ""))).append("}\n")
                        .append("    {").append(LatexEscape.escape(nonBlank(exp.company(), ""))).append("}")
                        .append("{").append(LatexEscape.escape(nonBlank(exp.location(), ""))).append("}\n");
                if (exp.bullets() != null && !exp.bullets().isEmpty()) {
                    tex.append("    \\resumeItemListStart\n");
                    for (String b : exp.bullets()) {
                        if (hasText(b)) {
                            tex.append("      \\resumeItem{").append(LatexEscape.escape(b)).append("}\n");
                        }
                    }
                    tex.append("    \\resumeItemListEnd\n");
                }
            }
            tex.append("\\resumeSubHeadingListEnd\n\n");
        }

        // Projects
        if (cv.projects() != null && !cv.projects().isEmpty()) {
            tex.append("\\section{Projects}\n\\resumeSubHeadingListStart\n");
            for (ProjectEntry proj : cv.projects()) {
                String title = "\\textbf{" + LatexEscape.escape(nonBlank(proj.name(), "")) + "}";
                if (proj.tech() != null && !proj.tech().isEmpty()) {
                    title += " $|$ \\emph{" + LatexEscape.escape(String.join(", ", proj.tech())) + "}";
                }
                tex.append("  \\resumeProjectHeading{").append(title).append("}{}\n");
                List<String> projBullets = new ArrayList<>();
                if (hasText(proj.description())) projBullets.add(proj.description());
                if (proj.bullets() != null) projBullets.addAll(proj.bullets());
                if (!projBullets.isEmpty()) {
                    tex.append("    \\resumeItemListStart\n");
                    for (String b : projBullets) {
                        if (hasText(b)) {
                            tex.append("      \\resumeItem{").append(LatexEscape.escape(b)).append("}\n");
                        }
                    }
                    tex.append("    \\resumeItemListEnd\n");
                }
            }
            tex.append("\\resumeSubHeadingListEnd\n\n");
        }

        // Education
        if (cv.education() != null && !cv.education().isEmpty()) {
            tex.append("\\section{Education}\n\\resumeSubHeadingListStart\n");
            for (EducationEntry ed : cv.education()) {
                tex.append("  \\resumeSubheading\n")
                        .append("    {").append(LatexEscape.escape(nonBlank(ed.institution(), ""))).append("}")
                        .append("{").append(LatexEscape.escape(nonBlank(ed.location(), ""))).append("}\n")
                        .append("    {").append(LatexEscape.escape(nonBlank(ed.degree(), ""))).append("}")
                        .append("{").append(LatexEscape.escape(nonBlank(ed.dates(), ""))).append("}\n");
            }
            tex.append("\\resumeSubHeadingListEnd\n\n");
        }

        // Skills
        if (cv.skills() != null && !cv.skills().isEmpty()) {
            tex.append("\\section{Technical Skills}\n\\begin{itemize}[leftmargin=0.15in, label={}]\n  \\small{\\item{\n");
            for (int i = 0; i < cv.skills().size(); i++) {
                SkillGroup sg = cv.skills().get(i);
                if (sg.items() == null || sg.items().isEmpty()) continue;
                tex.append("    \\textbf{").append(LatexEscape.escape(nonBlank(sg.category(), "Skills"))).append("}{: ")
                        .append(LatexEscape.escape(String.join(", ", sg.items()))).append("}");
                if (i < cv.skills().size() - 1) {
                    tex.append(" \\\\");
                }
                tex.append("\n");
            }
            tex.append("  }}\n\\end{itemize}\n\n");
        }

        tex.append("\\end{document}\n");
        return tex.toString();
    }

    public String renderCoverLetterHtml(OutreachPack pack, MasterCV cv) {
        String candidateName = nonBlank(cv != null ? cv.fullName() : "", "Candidate");
        TailoredCV headerProxy = new TailoredCV(
                pack.evaluationId(), pack.targetCompany(), pack.targetRole(),
                candidateName,
                cv != null ? cv.email() : "",
                cv != null ? cv.phone() : "",
                cv != null ? cv.location() : "",
                cv != null ? cv.links() : new Links("", "", ""),
                "", List.of(), List.of(), List.of(), List.of(), ""
        );

        StringBuilder html = new StringBuilder();
        html.append("""
                <!DOCTYPE html>
                <html lang="en">
                <head>
                  <meta charset="UTF-8" />
                  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
                  <title>%s - Cover Letter (%s)</title>
                  <style>
                    @page { size: letter; margin: 0.65in 0.75in; }
                    * { box-sizing: border-box; margin: 0; padding: 0; }
                    body {
                      font-family: Georgia, "Times New Roman", Times, serif;
                      font-size: 11.5px; line-height: 1.55; color: #111111; background: #ffffff;
                    }
                    .toolbar {
                      position: sticky; top: 0; z-index: 10;
                      display: flex; align-items: center; justify-content: space-between;
                      padding: 10px 16px; background: #0f172a; color: #f8fafc;
                      font-family: system-ui, -apple-system, sans-serif; font-size: 12px;
                    }
                    .toolbar button {
                      background: #4f46e5; color: #ffffff; border: 0; border-radius: 6px;
                      padding: 6px 12px; font-weight: 600; cursor: pointer;
                    }
                    @media print {
                      .toolbar { display: none !important; }
                      .page { margin: 0; max-width: none; padding: 0; }
                    }
                    .page { max-width: 720px; margin: 24px auto 40px; padding: 0 16px; }
                    .header { text-align: center; border-bottom: 1px solid #111111; padding-bottom: 8px; margin-bottom: 18px; }
                    .name { font-size: 21px; font-weight: 700; margin-bottom: 4px; }
                    .contact-row { font-size: 10.5px; display: flex; flex-wrap: wrap; justify-content: center; }
                    .contact-row a { color: #111111; text-decoration: underline; }
                    .contact-row > *:not(:last-child)::after { content: "\\00a0|"; margin-inline: 5px; }
                    .subject { font-weight: 700; margin-bottom: 14px; font-size: 12px; }
                    .para { margin-bottom: 11px; text-align: left; }
                  </style>
                </head>
                <body>
                  <div class="toolbar">
                    <span>CareerPilot Cover Letter Preview — %s (%s)</span>
                    <button onclick="window.print()">Save as PDF / Print</button>
                  </div>
                  <main class="page">
                    <header class="header">
                      <h1 class="name">%s</h1>
                      <div class="contact-row">
                """.formatted(
                escapeHtml(candidateName),
                escapeHtml(nonBlank(pack.targetCompany(), "Company")),
                escapeHtml(nonBlank(pack.targetRole(), "Role")),
                escapeHtml(nonBlank(pack.targetCompany(), "Company")),
                escapeHtml(candidateName)
        ));

        for (String itemHtml : buildHtmlContactItems(headerProxy)) {
            html.append("        <span>").append(itemHtml).append("</span>\n");
        }
        html.append("      </div>\n    </header>\n");
        if (hasText(pack.coverLetterSubject())) {
            html.append("    <p class=\"subject\">").append(escapeHtml(pack.coverLetterSubject())).append("</p>\n");
        }
        String body = pack.coverLetterBody() != null ? pack.coverLetterBody() : "";
        for (String paragraph : body.split("\\r?\\n\\s*\\r?\\n")) {
            String trimmed = paragraph.trim();
            if (!trimmed.isEmpty()) {
                html.append("    <p class=\"para\">")
                        .append(escapeHtml(trimmed).replace("\n", "<br/>"))
                        .append("</p>\n");
            }
        }
        html.append("  </main>\n</body>\n</html>\n");
        return html.toString();
    }

    public String buildCoverLetterFilename(OutreachPack pack, MasterCV cv) {
        return buildCoverLetterFilename(pack, cv, "html");
    }

    public String buildCoverLetterFilename(OutreachPack pack, MasterCV cv, String extension) {
        String name = nonBlank(cv != null ? cv.fullName() : "", "candidate").toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]+", "-").replaceAll("(^-|-$)", "");
        String company = nonBlank(pack.targetCompany(), "role").toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]+", "-").replaceAll("(^-|-$)", "");
        return "cover-letter-" + name + "-" + company + "." + extension;
    }

    /**
     * Strict XHTML + CSS 2.1 layout tailored for OpenHTMLToPDF so headless Java PDF rendering
     * produces crisp ATS-safe single-column Letter or A4 PDFs with exact margin geometry.
     */
    public String renderPdfXhtml(TailoredCV cv, String pageFormat) {
        boolean isA4 = "a4".equalsIgnoreCase(pageFormat);
        String pageRule = isA4 ? "@page { size: A4; margin: 11mm 12mm; }" : "@page { size: letter; margin: 0.42in 0.48in; }";

        StringBuilder xhtml = new StringBuilder();
        xhtml.append("""
                <?xml version="1.0" encoding="UTF-8"?>
                <!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Strict//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-strict.dtd">
                <html xmlns="http://www.w3.org/1999/xhtml" lang="en">
                <head>
                  <meta http-equiv="Content-Type" content="text/html; charset=UTF-8" />
                  <title>%s - CV</title>
                  <style type="text/css">
                    %s
                    * { box-sizing: border-box; }
                    body {
                      font-family: Georgia, "Times New Roman", Times, serif;
                      font-size: 10pt;
                      line-height: 1.35;
                      color: #000000;
                      margin: 0;
                      padding: 0;
                    }
                    .header { text-align: center; margin-bottom: 8px; }
                    .name { font-size: 18pt; font-weight: bold; margin: 0 0 3px 0; }
                    .contact { font-size: 9pt; margin: 0; }
                    .contact a { color: #000000; text-decoration: underline; }
                    .section { margin-bottom: 8px; }
                    .section-title {
                      font-size: 10pt;
                      font-weight: normal;
                      text-transform: uppercase;
                      letter-spacing: 0.04em;
                      border-bottom: 0.8pt solid #000000;
                      padding-bottom: 1px;
                      margin: 0 0 4px 0;
                      page-break-after: avoid;
                    }
                    .entry { margin-bottom: 6px; page-break-inside: avoid; }
                    table.row { width: 100%%; border-collapse: collapse; margin: 0; }
                    table.row td { padding: 0; vertical-align: baseline; }
                    table.row td.right { text-align: right; white-space: nowrap; }
                    .bold { font-weight: bold; }
                    .italic { font-style: italic; }
                    ul { margin: 2px 0 0 0; padding-left: 14px; }
                    li { margin-bottom: 1.5px; }
                    p { margin: 2px 0; }
                  </style>
                </head>
                <body>
                """.formatted(escapeHtml(nonBlank(cv.fullName(), "Candidate")), pageRule));

        xhtml.append("<div class=\"header\">\n");
        xhtml.append("  <h1 class=\"name\">").append(escapeHtml(nonBlank(cv.fullName(), "Candidate Name"))).append("</h1>\n");
        xhtml.append("  <p class=\"contact\">").append(String.join(" | ", buildHtmlContactItems(cv))).append("</p>\n");
        xhtml.append("</div>\n");

        if (hasText(cv.summary())) {
            xhtml.append("<div class=\"section\">\n");
            xhtml.append("  <h2 class=\"section-title\">Summary</h2>\n");
            xhtml.append("  <p>").append(formatHtmlInline(cv.summary())).append("</p>\n");
            xhtml.append("</div>\n");
        }

        if (cv.experience() != null && !cv.experience().isEmpty()) {
            xhtml.append("<div class=\"section\">\n  <h2 class=\"section-title\">Experience</h2>\n");
            for (WorkExperience exp : cv.experience()) {
                xhtml.append("  <div class=\"entry\">\n");
                xhtml.append("    <table class=\"row\"><tr><td class=\"bold\">")
                        .append(escapeHtml(nonBlank(exp.company(), "")))
                        .append("</td><td class=\"right\">")
                        .append(escapeHtml(nonBlank(exp.dates(), "")))
                        .append("</td></tr><tr><td class=\"italic\">")
                        .append(escapeHtml(nonBlank(exp.role(), "")))
                        .append("</td><td class=\"right italic\">")
                        .append(escapeHtml(nonBlank(exp.location(), "")))
                        .append("</td></tr></table>\n");
                if (exp.bullets() != null && !exp.bullets().isEmpty()) {
                    xhtml.append("    <ul>\n");
                    for (String b : exp.bullets()) {
                        if (hasText(b)) xhtml.append("      <li>").append(formatHtmlInline(b)).append("</li>\n");
                    }
                    xhtml.append("    </ul>\n");
                }
                xhtml.append("  </div>\n");
            }
            xhtml.append("</div>\n");
        }

        if (cv.projects() != null && !cv.projects().isEmpty()) {
            xhtml.append("<div class=\"section\">\n  <h2 class=\"section-title\">Projects</h2>\n");
            for (ProjectEntry proj : cv.projects()) {
                xhtml.append("  <div class=\"entry\">\n");
                xhtml.append("    <p><span class=\"bold\">").append(escapeHtml(nonBlank(proj.name(), ""))).append("</span>");
                if (proj.tech() != null && !proj.tech().isEmpty()) {
                    xhtml.append(" <span class=\"italic\">| ").append(escapeHtml(String.join(", ", proj.tech()))).append("</span>");
                }
                xhtml.append("</p>\n");
                if (hasText(proj.description())) {
                    xhtml.append("    <p>").append(formatHtmlInline(proj.description())).append("</p>\n");
                }
                if (proj.bullets() != null && !proj.bullets().isEmpty()) {
                    xhtml.append("    <ul>\n");
                    for (String b : proj.bullets()) {
                        if (hasText(b)) xhtml.append("      <li>").append(formatHtmlInline(b)).append("</li>\n");
                    }
                    xhtml.append("    </ul>\n");
                }
                xhtml.append("  </div>\n");
            }
            xhtml.append("</div>\n");
        }

        if (cv.education() != null && !cv.education().isEmpty()) {
            xhtml.append("<div class=\"section\">\n  <h2 class=\"section-title\">Education</h2>\n");
            for (EducationEntry ed : cv.education()) {
                xhtml.append("  <div class=\"entry\">\n");
                xhtml.append("    <table class=\"row\"><tr><td><span class=\"bold\">")
                        .append(escapeHtml(nonBlank(ed.institution(), "")))
                        .append("</span> — <span class=\"italic\">")
                        .append(escapeHtml(nonBlank(ed.degree(), "")))
                        .append("</span></td><td class=\"right\">")
                        .append(escapeHtml(nonBlank(ed.dates(), "")))
                        .append("</td></tr></table>\n");
                if (hasText(ed.coursework())) {
                    xhtml.append("    <p>").append(escapeHtml(ed.coursework())).append("</p>\n");
                }
                xhtml.append("  </div>\n");
            }
            xhtml.append("</div>\n");
        }

        if (cv.skills() != null && !cv.skills().isEmpty()) {
            xhtml.append("<div class=\"section\">\n  <h2 class=\"section-title\">Technical Skills</h2>\n");
            for (SkillGroup sg : cv.skills()) {
                if (sg.items() == null || sg.items().isEmpty()) continue;
                xhtml.append("  <p><span class=\"bold\">").append(escapeHtml(nonBlank(sg.category(), "Skills")))
                        .append(":</span> ").append(escapeHtml(String.join(", ", sg.items()))).append("</p>\n");
            }
            xhtml.append("</div>\n");
        }

        xhtml.append("</body>\n</html>\n");
        return xhtml.toString();
    }

    public String renderCoverLetterPdfXhtml(OutreachPack pack, MasterCV cv, String pageFormat) {
        boolean isA4 = "a4".equalsIgnoreCase(pageFormat);
        String pageRule = isA4 ? "@page { size: A4; margin: 16mm 19mm; }" : "@page { size: letter; margin: 0.65in 0.75in; }";
        String candidateName = nonBlank(cv != null ? cv.fullName() : "", "Candidate");
        TailoredCV headerProxy = new TailoredCV(
                pack.evaluationId(), pack.targetCompany(), pack.targetRole(),
                candidateName, cv != null ? cv.email() : "", cv != null ? cv.phone() : "",
                cv != null ? cv.location() : "", cv != null ? cv.links() : new Links("", "", ""),
                "", List.of(), List.of(), List.of(), List.of(), ""
        );

        StringBuilder xhtml = new StringBuilder();
        xhtml.append("""
                <?xml version="1.0" encoding="UTF-8"?>
                <!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Strict//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-strict.dtd">
                <html xmlns="http://www.w3.org/1999/xhtml" lang="en">
                <head>
                  <meta http-equiv="Content-Type" content="text/html; charset=UTF-8" />
                  <title>%s - Cover Letter</title>
                  <style type="text/css">
                    %s
                    body { font-family: Georgia, "Times New Roman", Times, serif; font-size: 11pt; line-height: 1.5; color: #111111; margin: 0; padding: 0; }
                    .header { text-align: center; border-bottom: 1pt solid #111111; padding-bottom: 8px; margin-bottom: 16px; }
                    .name { font-size: 18pt; font-weight: bold; margin: 0 0 3px 0; }
                    .contact { font-size: 9.5pt; margin: 0; }
                    .contact a { color: #111111; text-decoration: underline; }
                    .subject { font-weight: bold; margin: 0 0 12px 0; font-size: 11pt; }
                    .para { margin: 0 0 10px 0; }
                  </style>
                </head>
                <body>
                  <div class="header">
                    <h1 class="name">%s</h1>
                    <p class="contact">%s</p>
                  </div>
                """.formatted(
                escapeHtml(candidateName),
                pageRule,
                escapeHtml(candidateName),
                String.join(" | ", buildHtmlContactItems(headerProxy))
        ));

        if (hasText(pack.coverLetterSubject())) {
            xhtml.append("  <p class=\"subject\">").append(escapeHtml(pack.coverLetterSubject())).append("</p>\n");
        }
        String body = pack.coverLetterBody() != null ? pack.coverLetterBody() : "";
        for (String paragraph : body.split("\\r?\\n\\s*\\r?\\n")) {
            String trimmed = paragraph.trim();
            if (!trimmed.isEmpty()) {
                xhtml.append("  <p class=\"para\">")
                        .append(escapeHtml(trimmed).replace("\n", "<br />"))
                        .append("</p>\n");
            }
        }
        xhtml.append("</body>\n</html>\n");
        return xhtml.toString();
    }

    public String buildFilename(TailoredCV cv, String extension) {
        String name = nonBlank(cv.fullName(), "candidate").toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]+", "-");
        String company = nonBlank(cv.targetCompany(), "role").toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]+", "-");
        String cleanName = name.replaceAll("(^-|-$)", "");
        String cleanCompany = company.replaceAll("(^-|-$)", "");
        return "cv-" + cleanName + "-" + cleanCompany + "." + extension;
    }

    private static List<String> buildHtmlContactItems(TailoredCV cv) {
        List<String> items = new ArrayList<>();
        if (hasText(cv.location())) items.add(escapeHtml(cv.location()));
        if (hasText(cv.phone())) items.add(escapeHtml(cv.phone()));
        if (hasText(cv.email())) {
            String safeMail = LatexEscape.sanitizeUrl(cv.email());
            items.add(hasText(safeMail)
                    ? "<a href=\"" + escapeHtml(safeMail) + "\">" + escapeHtml(cv.email()) + "</a>"
                    : escapeHtml(cv.email()));
        }
        if (cv.links() != null) {
            addHtmlLink(items, cv.links().linkedin(), "LinkedIn");
            addHtmlLink(items, cv.links().github(), "GitHub");
            addHtmlLink(items, cv.links().portfolio(), "Portfolio");
        }
        return items;
    }

    private static void addHtmlLink(List<String> items, String rawUrl, String label) {
        if (!hasText(rawUrl)) return;
        String safe = LatexEscape.sanitizeUrl(rawUrl);
        if (hasText(safe)) {
            items.add("<a href=\"" + escapeHtml(safe) + "\" target=\"_blank\" rel=\"noopener\">" + escapeHtml(label) + "</a>");
        }
    }

    private static List<String> buildLatexContactParts(TailoredCV cv) {
        List<String> parts = new ArrayList<>();
        if (hasText(cv.phone())) parts.add(LatexEscape.escape(cv.phone()));
        if (hasText(cv.email())) {
            String safeMail = LatexEscape.sanitizeUrl(cv.email());
            parts.add(hasText(safeMail)
                    ? "\\href{" + LatexEscape.escape(safeMail, Mode.URL) + "}{\\underline{" + LatexEscape.escape(cv.email()) + "}}"
                    : LatexEscape.escape(cv.email()));
        }
        if (cv.links() != null) {
            addLatexLink(parts, cv.links().linkedin(), "LinkedIn");
            addLatexLink(parts, cv.links().github(), "GitHub");
            addLatexLink(parts, cv.links().portfolio(), "Portfolio");
        }
        if (hasText(cv.location())) parts.add(LatexEscape.escape(cv.location()));
        return parts;
    }

    private static void addLatexLink(List<String> parts, String rawUrl, String label) {
        if (!hasText(rawUrl)) return;
        String safe = LatexEscape.sanitizeUrl(rawUrl);
        if (hasText(safe)) {
            parts.add("\\href{" + LatexEscape.escape(safe, Mode.URL) + "}{\\underline{" + LatexEscape.escape(label) + "}}");
        }
    }

    private static String formatHtmlInline(String raw) {
        String escaped = escapeHtml(raw);
        Matcher m = BOLD_SEGMENT.matcher(escaped);
        StringBuilder sb = new StringBuilder();
        while (m.find()) {
            m.appendReplacement(sb, Matcher.quoteReplacement("<strong>" + m.group(1) + "</strong>"));
        }
        m.appendTail(sb);
        return sb.toString();
    }

    private static String escapeHtml(String s) {
        if (s == null) return "";
        return s.replace("&", "&amp;")
                .replace("<", "&lt;")
                .replace(">", "&gt;")
                .replace("\"", "&quot;")
                .replace("'", "&#39;");
    }

    private static boolean hasText(String s) {
        return s != null && !s.isBlank();
    }

    private static String nonBlank(String s, String fallback) {
        return hasText(s) ? s.trim() : fallback;
    }
}
