# PRD: Media Streamer v2.0 - Feature Enhancement

## 1. Overview

### 1.1 Purpose
Media Streamer v2.0은 기존 미디어 스트리밍 서버에 대폭적인 UI/UX 개선과 편의 기능을 추가하여 사용자 경험을 크게 향상시킵니다.

### 1.2 Current State (v1.3)
- 기본 미디어 스트리밍 (이미지, 비디오, 오디오, 텍스트)
- 파일 업로드 (날짜별 분류)
- 댓글 기능
- 파일 다운로드

### 1.3 Target State (v2.0)
- 완전한 UI 커스터마이징 (다크/라이트 모드, 그리드/리스트, 썸네일 크기)
- 고급 미디어 뷰어 (슬라이드쇼, 줌, 회전, 배속, PIP)
- 편의 기능 (즐겨찾기, 히스토리, 다중 다운로드, QR 코드)
- 관리 기능 (폴더 생성, 용량 표시, 비디오 썸네일)

---

## 2. Feature Specifications

### Phase 1: UI/UX Features

#### 2.1 Dark/Light Mode Toggle
- **Description**: 다크 모드와 라이트 모드 간 전환
- **Storage**: localStorage에 설정 저장
- **UI**: 헤더에 토글 버튼 (🌙/☀️)
- **Implementation**: CSS 변수 기반 테마 시스템

#### 2.2 Grid/List View Toggle
- **Description**: 파일 목록을 그리드 또는 리스트 형태로 표시
- **Grid View**: 현재 방식 (썸네일 + 이름)
- **List View**: 테이블 형태 (이름, 크기, 날짜, 타입)
- **UI**: 뷰 전환 버튼 (⊞/≡)

#### 2.3 Thumbnail Size Slider
- **Description**: 슬라이더로 썸네일 크기 조절
- **Range**: 100px ~ 300px
- **Storage**: localStorage에 저장

#### 2.4 File Sort Options
- **Options**: 이름(A-Z, Z-A), 날짜(최신/오래된), 크기(큰/작은), 타입
- **UI**: 드롭다운 선택

#### 2.5 Search Function
- **Description**: 현재 폴더 내 파일명 검색
- **Type**: 실시간 필터링 (입력 시 즉시 반영)
- **UI**: 검색 입력 필드

---

### Phase 2: Media Viewer Enhancements

#### 2.6 Slideshow Mode
- **Description**: 이미지 자동 넘김
- **Interval**: 3초, 5초, 10초 선택 가능
- **Controls**: 시작/정지, 간격 설정
- **UI**: ▶️ 슬라이드쇼 버튼

#### 2.7 Image Zoom (Mouse Wheel)
- **Description**: 마우스 휠로 이미지 확대/축소
- **Range**: 0.5x ~ 4x
- **Reset**: 더블클릭으로 원래 크기

#### 2.8 Image Rotation
- **Description**: 90도 단위 회전
- **UI**: 회전 버튼 (↻/↺)

#### 2.9 Video Speed Control
- **Options**: 0.25x, 0.5x, 1x, 1.5x, 2x
- **UI**: 비디오 플레이어 위 드롭다운

#### 2.10 Video A-B Repeat
- **Description**: 구간 반복 재생
- **UI**: A 설정 버튼, B 설정 버튼, 반복 토글

#### 2.11 PIP Mode
- **Description**: Picture-in-Picture 모드
- **UI**: PIP 버튼
- **Implementation**: HTML5 PIP API

---

### Phase 3: Convenience Features

#### 2.12 Favorites (Bookmarks)
- **Description**: 자주 보는 파일 즐겨찾기
- **Storage**: localStorage 또는 서버 JSON
- **UI**: ★ 버튼으로 추가/제거, 즐겨찾기 탭

#### 2.13 Recent History
- **Description**: 최근 본 파일 목록
- **Storage**: localStorage (최대 50개)
- **UI**: 히스토리 탭 또는 패널

#### 2.14 Multi-Select Download (ZIP)
- **Description**: 여러 파일 선택 후 ZIP으로 다운로드
- **Selection**: 체크박스로 다중 선택
- **Implementation**: archiver 라이브러리 사용
- **UI**: 선택 모드 토글, 다운로드 버튼

#### 2.15 QR Code Display
- **Description**: 터널 URL을 QR 코드로 표시
- **Trigger**: 터널 시작 시 자동 생성
- **UI**: QR 코드 모달
- **Implementation**: qrcode 라이브러리

---

### Phase 4: Admin Features

#### 2.16 Folder Creation
- **Description**: 업로드 폴더 내 하위 폴더 생성
- **Permission**: Admin only
- **UI**: 폴더 생성 버튼 + 모달

#### 2.17 Disk Usage Display
- **Description**: 전체/사용 중 디스크 용량 표시
- **UI**: 사이드바 하단에 용량 바
- **Implementation**: Node.js disk-usage

#### 2.18 Video Thumbnails
- **Description**: 비디오 파일 썸네일 자동 생성
- **Implementation**: ffmpeg를 통한 프레임 추출
- **Fallback**: ffmpeg 미설치 시 아이콘 표시
- **Cache**: thumbnails/ 폴더에 캐시

---

## 3. Technical Implementation

### 3.1 New Dependencies
```json
{
  "archiver": "^6.0.0",
  "qrcode": "^1.5.3"
}
```

### 3.2 Optional Dependencies
- ffmpeg (비디오 썸네일용, 시스템 설치)

### 3.3 New Files
- `thumbnails/` - 비디오 썸네일 캐시
- `favorites.json` - 즐겨찾기 데이터

### 3.4 CSS Architecture
- CSS 변수 기반 테마 시스템
- 다크/라이트 모드 변수 분리

---

## 4. Success Criteria

- [ ] 모든 기능이 localhost에서 정상 동작
- [ ] 외부 접속(터널)에서도 정상 동작
- [ ] 기존 기능(업로드, 댓글, 다운로드) 유지
- [ ] 반응형 디자인 유지
- [ ] 에러 없이 서버 구동

---

## 5. Risk & Mitigation

| Risk | Mitigation |
|------|------------|
| ffmpeg 미설치 | 아이콘 fallback |
| ZIP 생성 메모리 | 스트리밍 방식 사용 |
| localStorage 용량 | 오래된 히스토리 자동 정리 |

---

## 6. Version
- Current: v1.3.0
- Target: v2.0.0
