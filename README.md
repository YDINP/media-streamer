# Media Streamer v2.0

로컬 미디어 파일을 스트리밍하는 웹 서버입니다.

## 기능

### UI/UX
- 다크/라이트 모드 토글
- 그리드/리스트 뷰 전환
- 썸네일 크기 조절
- 파일 정렬 (이름, 날짜, 크기, 타입)
- 실시간 검색

### 미디어 뷰어
- 슬라이드쇼 모드 (3s/5s/10s)
- 이미지 줌 (마우스 휠)
- 이미지 회전
- 비디오 속도 조절
- 비디오 A-B 구간 반복
- PIP 모드

### 편의 기능
- 즐겨찾기
- 최근 본 파일 히스토리
- 다중 선택 ZIP 다운로드
- QR 코드 (터널 URL)
- 댓글 기능

### 관리 기능
- 폴더 추가/삭제 (Admin)
- 파일 업로드
- 디스크 사용량 표시

## 설치

```bash
npm install
```

## 실행

```bash
node server.js
```

서버가 http://localhost:3456 에서 실행됩니다.

## 외부 접속 (Cloudflare Tunnel)

```bash
cloudflared tunnel --url http://localhost:3456
```

## 라이선스

MIT
