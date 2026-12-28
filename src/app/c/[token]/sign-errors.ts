/**
 * Lỗi khi khách ký hợp đồng / phụ lục. Trước đây mọi lỗi đều hiện đúng một câu
 * "Có lỗi xảy ra", nên khách lẫn studio không biết phải làm gì tiếp.
 */

/** Mã lỗi từ câu trả lời của /api/c/<token>; mất mạng (null) → "network". */
export async function signErrorCode(res: Response | null): Promise<string> {
  if (!res) return "network";
  const j = (await res.json().catch(() => null)) as { error?: string } | null;
  return j?.error || "server_error";
}

/** Gặp các mã này thì tải lại hợp đồng: trạng thái thật có thể đã đổi. */
export const SIGN_RECHECK = new Set(["network", "server_error", "already_signed", "awaiting_studio"]);

const TEXT: Record<string, { vi: string; en: string }> = {
  network: {
    vi: "Mạng không ổn định, chưa gửi được chữ ký. Bạn kiểm tra mạng rồi bấm ký lại nhé.",
    en: "Connection problem — your signature wasn't sent. Please check your network and try again.",
  },
  already_signed: {
    vi: "Đã có chữ ký trước đó. Bạn tải lại trang để xem nhé.",
    en: "This has already been signed. Please reload the page.",
  },
  awaiting_studio: {
    vi: "Studio đang hoàn thiện hợp đồng — bạn sẽ ký được khi studio gửi lại.",
    en: "The studio is still finalising this contract — you can sign once they send it again.",
  },
  plan_locked: {
    vi: "Hợp đồng đang tạm khoá do gói dịch vụ của studio đã hết hạn. Vui lòng liên hệ studio.",
    en: "This contract is locked because the studio's plan has expired. Please contact the studio.",
  },
  rate_limited: {
    vi: "Bạn thao tác hơi nhanh. Chờ khoảng 1 phút rồi ký lại nhé.",
    en: "Too many attempts. Please wait about a minute and try again.",
  },
  too_large: {
    vi: "Chữ ký quá lớn. Bạn bấm Xoá chữ ký rồi ký gọn lại nhé.",
    en: "The signature is too large. Please clear it and sign more simply.",
  },
  wrong_phone: {
    vi: "Số điện thoại của hợp đồng vừa được đổi. Bạn tải lại trang và nhập lại nhé.",
    en: "The contract's phone number has changed. Please reload the page and enter it again.",
  },
};

export function signErrorText(code: string, lang: "vi" | "en"): string {
  return TEXT[code]?.[lang] ?? (lang === "vi" ? "Hệ thống đang bận, chưa ký được. Bạn thử lại sau ít phút nhé." : "Something went wrong. Please try again in a few minutes.");
}
