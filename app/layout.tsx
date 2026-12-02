import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "프레스체크 PressCheck",
  description: "업종별 검수 기준표로 보도자료의 규제 위반 소지 표현을 찾아 수정안을 제안합니다.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ko" className="h-full antialiased">
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
