// The same rules travel with a downloaded document. Only the palette comes from the reader.
export const meetingStyle = `
.meeting-paper {--ml-accent:var(--lamp-voice);font-size:max(16px,16px * var(--text-size,1));line-height:1.55}
.meeting-paper .meeting-section {padding:20px 0 23px;overflow-wrap:anywhere;border-bottom:1px solid var(--border)}
.meeting-paper .meeting-section>small {font-size:12px;font-weight:600;letter-spacing:.03em;color:var(--ml-accent)}
.meeting-paper h3 {font-size:1.28em;letter-spacing:-.02em;line-height:1.28;margin:5px 0 9px}
.meeting-paper .meeting-content>p {font-size:1.055em;line-height:1.5;margin:0;white-space:pre-wrap}
.meeting-paper .meeting-section>aside:not([hidden]) {background:var(--bg-bubble);border-left:3px solid var(--ml-accent);margin:10px 0;padding:10px 14px;border-radius:4px 10px 10px 4px;white-space:pre-wrap}
.meeting-paper aside:not([hidden]) + .meeting-content {color:var(--text-2)}
.meeting-layout {container-type:inline-size;margin-top:14px;min-width:0}
.meeting-layout * {box-sizing:border-box;min-width:0}
.meeting-layout :is(p,h4,ol,ul,dl,dd,pre,figure,blockquote) {margin:0}
.meeting-layout :is(p,h4) {white-space:normal;font-size:1em;line-height:1.5}
.meeting-layout :is(ul,ol) {padding-inline-start:1.3em}
.meeting-layout li+li {margin-top:5px}
.meeting-layout :is(small,figcaption) {font-size:.84em;font-weight:500;line-height:1.45;color:var(--text-2)}
.meeting-layout :is(dt,h4) {font-weight:650}
.meeting-layout dd {margin:2px 0 8px;padding-inline-start:1em}
.meeting-layout :is(p,h4,div,figure,figcaption,ul,ol,table,pre,blockquote,dl)+:is(p,h4,div,figure,figcaption,ul,ol,table,pre,blockquote,dl) {margin-top:11px}
.meeting-layout> :not(:first-child) {margin-top:12px}
.meeting-layout .ml-compare {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,145px),1fr));gap:9px}
.meeting-layout .ml-compare>* {margin:0;padding:11px 13px;border:1px solid var(--border);background:var(--bg-elev);border-radius:11px}
.meeting-layout .ml-compare>*>small {display:block}
.meeting-layout .ml-compare small+strong {display:block;color:var(--ml-accent);font-size:1.35em;line-height:1.3;margin-top:5px;font-variant-numeric:tabular-nums}
.meeting-layout :is(.ml-flow,.ml-steps,.ml-checklist) {list-style:none;padding:0}
.meeting-layout .ml-flow {display:flex;align-items:stretch;gap:24px;flex-wrap:wrap}
.meeting-layout .ml-flow>* {flex:1 1 4.5em;margin:0;position:relative;text-align:center;padding:9px 7px;font-size:.94em;font-weight:600;border-radius:9px;border:1px solid color-mix(in srgb,var(--ml-accent) 34%,transparent);background:color-mix(in srgb,var(--ml-accent) 8%,transparent)}
.meeting-layout .ml-flow>*+*::before {position:absolute;content:'→';right:100%;width:26px;top:50%;transform:translateY(-50%);color:var(--ml-accent);font-size:1.15em}
@container (max-width:550px) {
  .meeting-layout .ml-flow {flex-direction:column;gap:19px}
  .meeting-layout .ml-flow>* {flex:auto;padding:6px 12px}
  .meeting-layout .ml-flow>*+*::before {content:'↓';top:-11px;right:calc(50% - 13px)}
}
.meeting-layout .ml-steps {counter-reset:step}
.meeting-layout :is(.ml-checklist,.ml-steps)>li {position:relative;padding-left:2.1em;margin:9px 0;counter-increment:step}
.meeting-layout :is(.ml-checklist,.ml-steps)>li::before {content:counter(step);position:absolute;left:0;top:0;width:1.8em;line-height:1.8;text-align:center;border-radius:50%;font-weight:650;font-size:.85em;background:var(--bg-bubble);color:var(--ml-accent)}
.meeting-layout .ml-checklist>li::before {content:'□';background:none;font-size:1.2em;line-height:1.2;width:1.3em}
.meeting-layout :is(.ml-question,.ml-risk,.ml-decision,blockquote) {--ml-tone:var(--ml-accent);border-inline-start:3px solid var(--ml-tone);padding:10px 14px;border-radius:3px 10px 10px 3px;background:color-mix(in srgb,var(--ml-tone) 9%,transparent)}
.meeting-layout .ml-risk {--ml-tone:var(--warning)}
.meeting-layout .ml-decision {--ml-tone:var(--ok)}
.meeting-layout :is(mark,ins,del) {color:inherit;border-radius:4px;padding:0 3px}
.meeting-layout mark {background:color-mix(in srgb,var(--warning) 22%,transparent)}
.meeting-layout ins {background:color-mix(in srgb,var(--ok) 20%,transparent)}
.meeting-layout del {background:color-mix(in srgb,var(--danger) 16%,transparent)}
.meeting-layout .ml-table {max-width:100%;overflow:auto;border:1px solid var(--border);border-radius:11px}
.meeting-layout table {width:100%;border-spacing:0;border-collapse:collapse;font:inherit;font-size:.93em;font-variant-numeric:tabular-nums}
.meeting-layout :is(th,td,caption) {text-align:left;vertical-align:top;padding:9px 11px;min-width:min(6.5em,30cqi);overflow-wrap:anywhere}
.meeting-layout th {background:var(--bg-bubble);font-weight:600;color:var(--text-2)}
.meeting-layout tr+tr,.meeting-layout thead+tbody {border-top:1px solid var(--border)}
.meeting-layout code {font:.9em/1.5 var(--font-mono);color:var(--inline-code)}
.meeting-layout pre {white-space:pre;max-width:100%;overflow:auto;padding:12px 14px;background:var(--bg-code);border:1px solid var(--border);border-radius:10px;font:.89em/1.55 var(--font-mono)}
.meeting-layout pre code {font:inherit;color:inherit}
`;

export const exportStyle = `
body {--text-2:#b8c5d4;--border:#8794a957;--bg-elev:#172231;--bg-bubble:#1c2a3a;--bg-code:#0c131d;--lamp-voice:#79ded7;--warning:#f2bb61;--ok:#7ddba0;--danger:#ff9494;--inline-code:#ffb48a;--font-mono:ui-monospace,monospace;
  margin:4vw auto;max-width:850px;padding:0 5vw;background:#101721;color:#eff4fa;font:17px/1.6 system-ui}
body:has(input:checked) {--text-2:#43546a;--bg-elev:#f7fafc;--bg-bubble:#edf2f6;--bg-code:#f3f6fa;--lamp-voice:#006e71;--warning:#915b09;--ok:#187043;--danger:#bc3132;--inline-code:#963a20;background:white;color:#14212f}
.meeting-line {padding:1em 0;border-top:1px solid var(--border)}
.meeting-line :is(p,aside) {white-space:pre-wrap;overflow-wrap:anywhere}
.meeting-line aside {padding:1em;border-left:3px solid var(--lamp-voice)}
summary,label {cursor:pointer}
label {float:right}
`;
