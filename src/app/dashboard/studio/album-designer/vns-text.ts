/* Tên và ngày minh hoạ trong chữ của bộ mẫu — cùng nội dung với app/src/core/vnsText.ts bên Albumi (Album-layout). */
export interface VnsVars { title?: string; bride?: string; groom?: string; date?: string }

const set = (s: string) => new Set(s.split(',').map(x => x.trim()));
// Tên hay dùng trong bộ mẫu. Bỏ các tên cũng là từ thường (An Nhiên, Bình Yên, Thanh Xuân, Ngân Hà…)
const BRIDES = set('Hải Yến,Mai Chi,Tường Vy,Ngọc Lan,Thu Hà,Khánh Linh,Minh Anh,Tú Anh,Diệu Hiền,Lan Anh,Quỳnh Như,Bích Thủy,Thanh Trúc,Hoài An,Cẩm Tú,Thùy Dương,Yến Nhi,Gia Hân,Kim Ngân,Hà My,Ái Vân,Nhã Uyên,Phương Nhi,Thảo Vy,Bảo Trân,Khánh Vy,Khánh An,Thiên Kim,Hồng Nhung,Diễm Quỳnh,Vân Khánh,Mỹ Duyên,Thanh Hà,Lệ Quyên,Tố Uyên,Diệu Linh,Hạ Vy,Trà My,Ngọc Trâm,Bảo Châu,Tuệ Lâm,Minh Ngọc,Kiều Trinh,Thục Anh,Tâm Đoan,Hoài Thu,Yên Đan,Nghi Dung,Gia Linh,Hương Giang,Tường Lam,Uyên Nhi,Kim Chi,Bích Ngọc,Như Quỳnh,Phương Thảo,Thu Phương,Linh Đan,Quỳnh Chi,Lan Hương,Trâm Anh,Khả Hân,Giáng My,Thùy Linh,Vy Oanh,Minh Thư,Quế Chi,Ngọc Ánh,Ngọc Hân');
const GROOMS = set('Tuấn Minh,Quốc Bảo,Minh Quân,Hoàng Nam,Đức Anh,Gia Khánh,Duy Khang,Thiên Phú,Hải Đăng,Thành Long,Trí Dũng,Việt Hoàng,Anh Tuấn,Thế Vinh,Minh Đức,Hữu Phước,Khôi Nguyên,Xuân Phong,Đăng Khoa,Phúc Thịnh,Bá Long,Quang Vinh,Trung Hiếu,Công Minh,Nhật Minh,Đức Huy,Duy Khánh,Đình Phong,Hải Nam,Anh Khoa,Khải Minh,Hoàng Long,Hùng Cường,Thanh Tùng,Gia Bảo,Đức Toàn,Mạnh Hà,Hữu Nghĩa,Công Thành,Vĩnh Khang,Ngọc Sơn,Xuân Bách,Thế Anh,Minh Triết,Văn Khôi,Quang Dũng,Tấn Phát,Trọng Hiếu,Bảo Nam,Quốc Việt,Đăng Quang,Nam Phong,Tuấn Kiệt,Lâm Vũ,Nhật Huy,Trung Kiên,Phúc Khang,Chí Kiên,Huy Hoàng,Thiên Ân,Thái Sơn,Tiến Đạt,Tiến Dũng,Mạnh Cường');

const WORD = '\\p{Lu}[\\p{L}]*';
const NAME = `${WORD}(?: ${WORD}){0,3}`;
const PAIR = new RegExp(`(?<![\\p{L}])(${NAME})(\\s+(?:&|và|VÀ)\\s+)(${NAME})(?![\\p{L}])`, 'gu');
/** Cụm "A & B" quen thuộc không phải tên người */
const NOT_NAME = /(^|\s)(to|the|mr|mrs|have|hold|love|you|me|he|she|his|her|hers|save|date|forever|always|food|drink|eat|bride|groom|lady|cô|dâu|chú|rể|nhà|trai|gái|ba|mẹ|tiệc|lễ)(\s|$)/iu;
const isPair = (a: string, b: string) => !NOT_NAME.test(a) && !NOT_NAME.test(b);

const NUM_DATE = /(?<!\d)(\d{1,2})(\s*[./·-]\s*)(\d{1,2})(\s*[./·-]\s*)(20\d\d)(?!\d)/g;
const VI_DATE = /((?:thứ \p{L}+|chủ nhật)\s*,\s*)?(ngày )?(\d{1,2}) tháng (\d{1,2})(,? năm |, ?| )(20\d\d)/giu;
const EN_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const EN_DATE = new RegExp(`((?:Sun|Mon|Tues|Wednes|Thurs|Fri|Satur)day, )?(${EN_MONTHS.join('|')}) (\\d{1,2}), (20\\d\\d)`, 'gi');
const VI_DAYS = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'];
const EN_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** Ngày khách nhập (20 · 09 · 2026, 20/9/2026, 2026-09-20…) */
export function parseDate(s: string | undefined): { d: number; m: number; y: number } | null {
  const iso = /(?<!\d)(20\d\d)\D(\d{1,2})\D(\d{1,2})(?!\d)/.exec(s ?? '');
  const x = iso ? [iso[0], iso[3], iso[2], iso[1]] : /(\d{1,2})\D+(\d{1,2})\D+(20\d\d)/.exec(s ?? '');
  if (!x) return null;
  const [d, m, y] = [Number(x[1]), Number(x[2]), Number(x[3])];
  // new Date tự tràn sang tháng sau nếu ngày không có thật (31/2)
  return m >= 1 && m <= 12 && d >= 1 && new Date(y, m - 1, d).getDate() === d ? { d, m, y } : null;
}

const isUpper = (s: string) => s === s.toLocaleUpperCase('vi') && s !== s.toLocaleLowerCase('vi');
const like = (sample: string, s: string) => (isUpper(sample) ? s.toLocaleUpperCase('vi') : s);
const title = (s: string) => s.toLocaleLowerCase('vi').replace(/(^|\s)\p{L}/gu, c => c.toLocaleUpperCase('vi'));
const two = (n: number, sample: string) => (sample.length > 1 ? String(n).padStart(2, '0') : String(n));

export function fillText(text: string, v: VnsVars): string {
  let out = text;
  if (v.title) out = out.replace(PAIR, (all, a: string, _m: string, b: string) => (isPair(a, b) ? like(all, v.title!) : all));
  const alone = title(text.trim());
  if (v.bride && BRIDES.has(alone)) return like(text, v.bride);
  if (v.groom && GROOMS.has(alone)) return like(text, v.groom);
  const t = parseDate(v.date);
  if (t) {
    const day = new Date(t.y, t.m - 1, t.d).getDay();
    out = out
      .replace(NUM_DATE, (_a, d: string, s1: string, m: string, s2: string) => `${two(t.d, d)}${s1}${two(t.m, m)}${s2}${t.y}`)
      .replace(VI_DATE, (all, w: string | undefined, n: string | undefined, d: string, m: string, s: string) => like(all, `${w ? `${VI_DAYS[day]}, ` : ''}${n ?? ''}${two(t.d, d)} tháng ${two(t.m, m)}${s}${t.y}`))
      .replace(EN_DATE, (all, w: string | undefined) => like(all, `${w ? `${EN_DAYS[day]}, ` : ''}${EN_MONTHS[t.m - 1]} ${t.d}, ${t.y}`));
  }
  return out;
}

const test = (re: RegExp, s: string) => { re.lastIndex = 0; return re.test(s); };
/** Chữ còn tên người, ngày hay tên lớp minh hoạ của mẫu */
export function isSampleText(text: string): boolean {
  const alone = title(text.trim());
  if (BRIDES.has(alone) || GROOMS.has(alone)) return true;
  if ([...text.matchAll(PAIR)].some(m => isPair(m[1], m[3]))) return true;
  return test(NUM_DATE, text) || test(VI_DATE, text) || test(EN_DATE, text) || /l[ớỚ]p \d{1,2}\p{L}\d/iu.test(text) || /^\d{2}[A-D]\d{1,2}$/.test(text.trim());
}
