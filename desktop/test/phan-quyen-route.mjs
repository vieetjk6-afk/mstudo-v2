/* Kiểm thử HÀNG RÀO PHÂN QUYỀN ở các route ghi bằng service role.
 *
 * Vì sao quét nguồn: các route này ghi bằng service role nên KHÔNG qua RLS hay
 * trigger dưới DB — hàng rào duy nhất là vài dòng kiểm tra trong chính route.
 * Gỡ một dòng là mở lỗ mà `tsc`/`next build` vẫn xanh. Lượt rà soát 28/11/2026
 * tìm ra đúng kiểu đó: kế toán sửa được LƯƠNG thợ qua /api/studio/contract-crew
 * (trigger guard_contract_crew_accountant không chạy với service role), và một
 * id phân công lạ ghi đè được lịch thợ của studio khác.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const SRC = resolve(import.meta.dirname, "../../src");
const read = (p) => readFileSync(resolve(SRC, p), "utf8");

let fail = 0;
const check = (name, ok) => {
  if (!ok) fail++;
  console.log(`${ok ? "✓" : "✗"} ${name}`);
};

const crew = read("app/api/studio/contract-crew/route.ts");
const loadFn = crew.split("async function loadContract")[1]?.split("\nexport async function")[0] ?? "";
check("contract-crew: chặn kế toán trước khi ghi", /actingRole === "accountant"/.test(loadFn));
check("contract-crew: kiểm canActOnContract (nhân viên / chi nhánh)", /canActOnContract\(profile, contract\)/.test(loadFn));
const post = crew.split("export async function POST")[1] ?? "";
check(
  "contract-crew: UPDATE theo id phải trả về dòng của CHÍNH hợp đồng, không thì dừng",
  /\.eq\("contract_id", contract\.id\)\s*\.select\("id"\)/.test(post) && /if \(!hit\?\.length\)/.test(post),
);

for (const f of ["contract-deliver", "contract-drive"]) {
  const s = read(`app/api/studio/${f}/route.ts`);
  check(`${f}: chặn kế toán`, /actingRole === "accountant"/.test(s));
  check(`${f}: kiểm canActOnContract`, /canActOnContract\(profile, /.test(s));
}
check(
  "contract-drive: tạo thư mục HÀNG LOẠT không cho quản lý chi nhánh",
  /actingRole === "branch_manager"/.test(read("app/api/studio/contract-drive/route.ts")),
);

const life = read("app/api/studio/zalo/lifecycle/route.ts");
check("zalo/lifecycle: không lấy số tiền từ request", !/b\.amount/.test(life));
check("zalo/lifecycle: kiểm canActOnContract", /canActOnContract\(profile, c\)/.test(life));
check("zalo/lifecycle: chỉ báo cọc khi vừa có khoản thu (15 phút)", /15 \* 60_000/.test(life));

for (const f of ["app/api/upload/route.ts", "app/api/upload/large/route.ts"]) {
  check(`${f}: có trần upload mỗi tài khoản (đếm bền)`, /durableAllowed\(`upload:\$\{user\.id\}`, UPLOADS_PER_DAY, [^)]*true\)/.test(read(f)));
}

check("crew-schedule: chặn kế toán", /actingRole === "accountant"/.test(read("app/api/studio/crew-schedule/route.ts")));
check("vouchers: kế toán không sửa % ưu đãi của hợp đồng", /contract_loyalty"\) \{\s*\/\/[^\n]*\n\s*if \(profile\.actingRole === "accountant"\)/.test(read("app/api/studio/vouchers/route.ts")));

console.log(fail === 0 ? "\nTẤT CẢ ĐỀU ĐÚNG" : `\n${fail} kiểm thử SAI`);
process.exit(fail === 0 ? 0 : 1);
