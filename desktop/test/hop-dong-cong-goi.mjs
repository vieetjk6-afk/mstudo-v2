/* Kiểm thử CỔNG GÓI của hợp đồng ở trang khách.
 *
 * Lỗi đã gặp: màn hợp đồng mở từ gói Photographer Plus, nhưng cổng khách lại đòi
 * đúng gói Studio — khách của studio gói Plus còn hạn không ký được, bị báo "gói
 * dịch vụ của studio đã hết hạn".
 */
import { readFileSync } from "node:fs";
import { effectivePlan, planAllowsContracts, studioTier, STUDIO_TIER_RANK } from "../../src/lib/plans.ts";

let fail = 0;
const ok = (name, cond) => {
  if (!cond) fail++;
  console.log(`${cond ? "✓" : "✗"} ${name}`);
};
const doc = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");

const HOM_QUA = new Date(Date.now() - 86_400_000).toISOString();
const NGAY_MAI = new Date(Date.now() + 86_400_000).toISOString();

for (const p of ["photographer_plus", "studio"]) {
  ok(`gói ${p} CÒN hạn → khách ký được`, planAllowsContracts(effectivePlan(p, NGAY_MAI)) === true);
  ok(`gói ${p} HẾT hạn → khoá`, planAllowsContracts(effectivePlan(p, HOM_QUA)) === false);
}
for (const p of ["free", "basic", "photographer"]) ok(`gói ${p} không có hợp đồng`, planAllowsContracts(p) === false);
ok("admin luôn có, kể cả trên gói free", planAllowsContracts("free", true) === true);

// Trùng khít với màn hợp đồng phía studio: tạo được hợp đồng thì khách ký được.
const min = doc("src/lib/studio-nav.ts").match(/href: "\/dashboard\/studio\/contracts",.*?minTier: "(\w+)"/)?.[1];
ok("đọc được minTier của màn Hợp đồng", !!min);
for (const p of ["free", "basic", "photographer", "photographer_plus", "studio"]) {
  ok(`cổng khách khớp màn Hợp đồng — gói ${p}`, planAllowsContracts(p) === (STUDIO_TIER_RANK[studioTier(p)] >= STUDIO_TIER_RANK[min]));
}

for (const f of ["src/app/api/c/[token]/route.ts", "src/app/api/c/[token]/ke-hoach/route.ts"]) {
  const s = doc(f);
  ok(`${f} khoá theo planAllowsContracts`, /planLocked =\s*!planAllowsContracts\(/.test(s) && !s.includes("studioTier("));
}

// Báo giá → hợp đồng: mở cho mọi gói có hợp đồng, không riêng gói Studio.
for (const f of ["src/app/q/[token]/page.tsx", "src/app/api/quote/[token]/route.ts"]) {
  const s = doc(f);
  ok(`${f} theo planAllowsContracts`, s.includes("planAllowsContracts(effectivePlan(") && !s.includes("studioTier("));
}
ok("màn báo giá không đòi riêng gói Studio", !/canConvert=\{[^}]*"full"/.test(doc("src/app/dashboard/studio/quotes/[id]/page.tsx")));

if (fail) {
  console.error(`\n${fail} bài hỏng`);
  process.exit(1);
}
