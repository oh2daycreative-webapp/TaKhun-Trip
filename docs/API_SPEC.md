# API_SPEC.md — Takhun Trip

เอกสารนี้กำหนดมาตรฐาน API สำหรับเว็บแอป **Takhun Trip** เพื่อใช้ควบคุมการพัฒนา Frontend, Google Apps Script Web App และ Google Sheets ให้ทำงานร่วมกันอย่างเป็นระบบ

ระบบนี้ใช้แนวทาง:

```text
Frontend HTML/CSS/Vanilla JS
→ Fetch API
→ Google Apps Script Web App
→ Google Sheets
```

---

## 1. API Overview

### 1.1 Backend Platform

ใช้ **Google Apps Script Web App** เป็น Backend API

### 1.2 Main Entry Points

Google Apps Script ต้องมี function หลัก:

```javascript
function doGet(e) {}
function doPost(e) {}
```

### 1.3 API Pattern

ใช้ `action` เป็นตัวกำหนดว่าจะเรียกฟังก์ชันใด

ตัวอย่าง GET:

```text
GET {SCRIPT_URL}?action=getPlaces
```

ตัวอย่าง POST:

> Historical/general CMS example only: `createPlace` below is not an M7 Place Router action or compatibility alias. Section 21 is authoritative for M7 Place requests.

```json
{
  "action": "createPlace",
  "payload": {
    "name_th": "วิสาหกิจชุมชนท่องเที่ยวเขื่อนรัชชประภา"
  }
}
```

### 1.4 Data Format

ทุก API ต้องรับส่งข้อมูลเป็น JSON

### 1.5 Character Encoding

ต้องรองรับภาษาไทยเต็มรูปแบบ

```text
Content-Type: application/json; charset=utf-8
```

---

## 2. API Design Principles

1. ทุก response ต้องมีรูปแบบเดียวกัน
2. ทุก request ต้องมี `action`
3. POST ใช้ body shape ตาม action: data submissions ใช้ `payload`; Admin session validation/logout ใช้ top-level `token`
4. Public API อ่านข้อมูลได้โดยไม่ต้อง login
5. Protected Admin actions ต้องตรวจ authoritative session token except `adminLogin`
6. ห้ามให้หน้า Public เห็นข้อมูล `hidden`, `draft`, `deleted`
7. รีวิวใหม่ต้องเข้าสถานะ `pending`
8. ต้อง validate ข้อมูลก่อนบันทึก
9. ต้องใช้ Lock Service กับคำสั่งเขียนข้อมูล
10. ใช้ Cache Service กับข้อมูล Public ที่อ่านบ่อย
11. API ต้องไม่ throw error กลับเป็น HTML
12. Error ต้องอยู่ใน JSON format เท่านั้น

---

## 3. Standard Response Format

### 3.1 Success Response

```json
{
  "ok": true,
  "data": {},
  "message": "success"
}
```

### 3.2 List Response

```json
{
  "ok": true,
  "data": {
    "items": [],
    "total": 0
  },
  "message": "success"
}
```

### 3.3 Paginated Response

```json
{
  "ok": true,
  "data": {
    "items": [],
    "total": 100,
    "page": 1,
    "page_size": 20,
    "total_pages": 5
  },
  "message": "success"
}
```

### 3.4 Error Response

```json
{
  "ok": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "กรุณากรอกข้อมูลให้ครบ"
  }
}
```

---

## 4. Standard Error Codes

| Code | Meaning |
|---|---|
| `UNKNOWN_ACTION` | ไม่พบ action ที่เรียก |
| `VALIDATION_ERROR` | ข้อมูลไม่ถูกต้องหรือไม่ครบ |
| `NOT_FOUND` | ไม่พบข้อมูล |
| `UNAUTHORIZED` | ยังไม่ได้เข้าสู่ระบบ |
| `FORBIDDEN` | ไม่มีสิทธิ์ทำรายการ |
| `RATE_LIMITED` | มีคำขอ authentication มากเกินไป ให้ลองใหม่ภายหลัง |
| `DUPLICATE_ID` | id ซ้ำ |
| `SAVE_FAILED` | บันทึกข้อมูลไม่สำเร็จ |
| `DELETE_FAILED` | ลบข้อมูลไม่สำเร็จ |
| `CACHE_ERROR` | เกิดปัญหากับ cache |
| `SERVER_ERROR` | ข้อผิดพลาดทั่วไปของระบบ |

---

## 5. Request Method Rules

### 5.1 GET

ใช้สำหรับอ่านข้อมูล Public และข้อมูลที่ไม่เปลี่ยนแปลง

ตัวอย่าง:

```text
getPlaces
getPlaceDetail
getRoutes
getRouteDetail
getProducts
getEvents
getGallery
getSettings
```

### 5.2 POST

ใช้สำหรับสร้าง แก้ไข ลบ อนุมัติ และ action ที่เปลี่ยนข้อมูล

ตัวอย่าง:

```text
adminLogin
adminValidateSession
adminLogout
createPlace
updatePlace
deletePlace
submitReview
approveReview
updateSettings
```

---

## 6. Public API

Public API เป็น API ที่ผู้ใช้ทั่วไปเรียกได้โดยไม่ต้อง Login

---

## 6.1 `getSettings`

ใช้โหลดค่าตั้งค่าระบบ เช่น ชื่อเว็บ สโลแกน โลโก้ Hero Image และข้อมูลติดต่อ

### Request

```text
GET ?action=getSettings
```

### Response

```json
{
  "ok": true,
  "data": {
    "site_name": "Takhun Trip",
    "site_slogan_th": "เที่ยวตาขุน ครบในทริปเดียว",
    "site_slogan_en": "Discover Ta Khun in One Trip",
    "default_language": "th",
    "main_email": "oh2daycreative@gmail.com",
    "main_phone": "",
    "facebook_url": "",
    "line_url": "",
    "logo_url": "",
    "hero_image_url": "",
    "reviews_enabled": true,
    "events_enabled": true
  },
  "message": "success"
}
```

---

## 6.2 `getHomeData`

ใช้โหลดข้อมูลหน้าแรกในครั้งเดียว เพื่อลดจำนวน request

### Request

```text
GET ?action=getHomeData&lang=th
```

### Query Parameters

| Parameter | Required | Example | Description |
|---|---:|---|---|
| `lang` | no | `th` | ภาษา `th` หรือ `en`; ถ้าไม่ส่งหรือส่งค่าอื่นให้ใช้ `th` |

### Response

```json
{
  "ok": true,
  "data": {
    "featured_routes": [],
    "featured_places": [],
    "featured_products": [],
    "upcoming_events": [],
    "gallery_preview": []
  },
  "message": "success"
}
```

### Section Item Projections

แต่ละ section ต้องใช้ public list projection ของ API ต้นทางเท่านั้น ห้ามเพิ่ม response envelope, pagination metadata, status, internal field หรือ field สำหรับ UI โดยเฉพาะ

#### `featured_routes`

ใช้ item projection เดียวกับ `getRoutes`:

```json
{
  "route_id": "ROUTE-001",
  "name": "เส้นทางเที่ยวบ้านตาขุน 4 จุดหลัก",
  "short_description": "เส้นทางแนะนำจากเขื่อนสู่ชุมชน",
  "duration": "1 วัน",
  "travel_style": ["nature", "community", "photo"],
  "cover_image_url": "",
  "is_featured": true
}
```

ส่งเฉพาะข้อมูล `status = published` และ `is_featured = true` หลังเรียงตามกติกาของ `getRoutes` แล้วให้ไม่เกิน 2 รายการ

#### `featured_places`

ใช้ item projection เดียวกับ `getPlaces`:

```json
{
  "place_id": "BTK-001",
  "name": "วิสาหกิจชุมชนท่องเที่ยวเขื่อนรัชชประภา",
  "name_th": "วิสาหกิจชุมชนท่องเที่ยวเขื่อนรัชชประภา",
  "name_en": "Ratchaprapha Dam Community Tourism Enterprise",
  "district": "ban_ta_khun",
  "category": "community_tourism",
  "route_group": "main_point_1",
  "short_description": "จุดบริการท่องเที่ยวใกล้เขื่อนรัชชประภา",
  "phone": "083 789 4493",
  "google_maps_url": "https://maps.app.goo.gl/w3bUxMLBWFF1THb78",
  "latitude": "",
  "longitude": "",
  "cover_image_url": "",
  "is_featured": true,
  "is_main_route_point": true
}
```

ส่งเฉพาะข้อมูล `status = published` และ `is_featured = true` หลังเรียงตามกติกาของ `getPlaces` แล้วให้ไม่เกิน 4 รายการ

#### `featured_products`

ใช้ item projection เดียวกับ `getProducts`:

```json
{
  "product_id": "PROD-001",
  "name": "น้ำผึ้งพรุไทย ฮันนี่บี",
  "category": "honey",
  "producer_name": "วิสาหกิจชุมชนพรุไทย ฮันนี่บี",
  "related_place_id": "BTK-003",
  "description": "",
  "price_range": "",
  "phone": "081 396 8145",
  "contact_url": "",
  "google_maps_url": "https://maps.app.goo.gl/s8xAKHfxqCozuhEX7",
  "image_url": "",
  "is_featured": true
}
```

ส่งเฉพาะข้อมูล `status = published` และ `is_featured = true` หลังเรียงตามกติกาของ `getProducts` แล้วให้ไม่เกิน 4 รายการ

#### `upcoming_events`

ใช้ item projection เดียวกับ `getEvents`:

```json
{
  "event_id": "EVT-001",
  "title": "กิจกรรมเปิดเส้นทางท่องเที่ยวบ้านตาขุน",
  "event_type": "launch",
  "event_date": "2026-08-01",
  "start_time": "10:00",
  "end_time": "16:00",
  "location": "ตลาดคลองแสง",
  "image_url": "",
  "contact_name": "",
  "contact_phone": "",
  "register_url": ""
}
```

ส่งเฉพาะข้อมูล `status = published` ที่มี `event_date` ถูกต้องและมีวันที่ตั้งแต่วันปัจจุบันเป็นต้นไป หลังเรียงตามกติกาของ `getEvents` แล้วให้ไม่เกิน 3 รายการ

#### `gallery_preview`

ใช้ item projection เดียวกับ `getGallery`:

```json
{
  "media_id": "GAL-001",
  "title": "ทะเลสาบเชี่ยวหลาน",
  "media_type": "image",
  "category": "place",
  "related_place_id": "BTK-001",
  "image_url": "",
  "video_url": "",
  "thumbnail_url": "",
  "caption": "",
  "credit": ""
}
```

ส่งเฉพาะข้อมูล `status = published` ที่เป็น media row ถูกต้อง หลังเรียงตามกติกาปัจจุบันของ `getGallery` แล้วให้ไม่เกิน 6 รายการ

### Rules

- Effective language มีเพียง `th` และ `en`: ไม่ส่ง `lang` ให้ใช้ `th`, ส่ง `en` ให้ใช้ `en`, และค่าอื่นให้ normalize เป็น `th`
- ถ้าเลือก `lang=en` แต่ field ภาษาอังกฤษว่าง ให้ fallback เป็นภาษาไทยตามกติกาของ API ต้นทาง
- Deduplicate แต่ละ section ด้วย `route_id`, `place_id`, `product_id`, `event_id` หรือ `media_id` ตาม domain โดยเลือก valid item แรก และต้องรองรับ identifier ที่เหมือนชื่อ property บน prototype ได้อย่างปลอดภัย
- ต้อง filter, deduplicate และเรียงข้อมูลให้เสร็จก่อนใช้ limit `2/4/4/3/6`; equal values ต้องคงลำดับเดิมและห้าม mutate source rows
- Section ที่ไม่มีข้อมูลต้องเป็น `[]`; ถ้าทุก section ไม่มีข้อมูลยังต้องตอบ success พร้อม array ว่างครบทั้ง 5 section
- ถ้าอ่านข้อมูล, build หรือ validate section ใดไม่สำเร็จ ให้ทั้ง request ตอบ safe `SERVER_ERROR`; ห้ามตอบ partial data, warnings หรือ cache failure response
- ใช้ Cache Service 300 วินาที โดยมี effective key เฉพาะ `public:getHomeData:lang=th` และ `public:getHomeData:lang=en`
- Cache เฉพาะ successful response ที่มี envelope, section names และ item projections ตรงตาม contract; cache ที่ parse ไม่ได้ มี shape ผิด หรือมี field เกินต้องถูกละทิ้งและโหลดข้อมูลใหม่
- Cache Service failure ต้องไม่ทำให้ request ล้มเมื่อยังอ่านข้อมูลต้นทางได้ และห้ามใช้ Lock Service
- `getHomeData` ไม่อ่านหรือส่ง Settings และไม่ใช้ `maintenance_mode`, `events_enabled` หรือ `reviews_enabled` ควบคุม section ใด

---

## 6.3 `getPlaces`

ใช้โหลดรายการสถานที่ท่องเที่ยว

### Request

```text
GET ?action=getPlaces&district=ban_ta_khun&category=nature&route_group=main_point_1&keyword=เขื่อน&page=1&page_size=20&lang=th
```

### Query Parameters

| Parameter | Required | Example | Description |
|---|---:|---|---|
| `district` | no | `ban_ta_khun` | กรองอำเภอ |
| `category` | no | `nature` | กรองประเภท |
| `route_group` | no | `main_point_1` | กรองกลุ่มเส้นทาง |
| `keyword` | no | `เขื่อน` | คำค้น |
| `featured` | no | `true` | เฉพาะสถานที่เด่น |
| `main_route` | no | `true` | เฉพาะจุดหลัก |
| `page` | no | `1` | หน้าที่ต้องการ |
| `page_size` | no | `20` | จำนวนต่อหน้า |
| `lang` | no | `th` | ภาษา |

### Response

```json
{
  "ok": true,
  "data": {
    "items": [
      {
        "place_id": "BTK-001",
        "name": "วิสาหกิจชุมชนท่องเที่ยวเขื่อนรัชชประภา",
        "name_th": "วิสาหกิจชุมชนท่องเที่ยวเขื่อนรัชชประภา",
        "name_en": "Ratchaprapha Dam Community Tourism Enterprise",
        "district": "ban_ta_khun",
        "category": "community_tourism",
        "route_group": "main_point_1",
        "short_description": "จุดบริการท่องเที่ยวใกล้เขื่อนรัชชประภา",
        "phone": "083 789 4493",
        "google_maps_url": "https://maps.app.goo.gl/w3bUxMLBWFF1THb78",
        "latitude": "",
        "longitude": "",
        "cover_image_url": "",
        "is_featured": true,
        "is_main_route_point": true
      }
    ],
    "total": 1,
    "page": 1,
    "page_size": 20,
    "total_pages": 1
  },
  "message": "success"
}
```

### Rules

- แสดงเฉพาะ `status = published`
- ถ้าเลือก `lang=en` แต่ไม่มีข้อมูลอังกฤษ ให้ fallback เป็นภาษาไทย
- ถ้าไม่มีพิกัด ให้ยังแสดงในรายการได้ แต่ไม่ต้องแสดงเป็นหมุดบนแผนที่

---

## 6.4 `getPlaceDetail`

ใช้โหลดรายละเอียดสถานที่

### Request

```text
GET ?action=getPlaceDetail&place_id=BTK-001&lang=th
```

### Query Parameters

| Parameter | Required | Example |
|---|---:|---|
| `place_id` | yes | `BTK-001` |
| `lang` | no | `th` |

### Response

```json
{
  "ok": true,
  "data": {
    "place_id": "BTK-001",
    "name": "วิสาหกิจชุมชนท่องเที่ยวเขื่อนรัชชประภา",
    "name_th": "วิสาหกิจชุมชนท่องเที่ยวเขื่อนรัชชประภา",
    "name_en": "",
    "district": "ban_ta_khun",
    "province": "สุราษฎร์ธานี",
    "route_group": "main_point_1",
    "category": "community_tourism",
    "short_description": "",
    "description": "",
    "activities": "",
    "highlight": "",
    "phone": "083 789 4493",
    "line_url": "",
    "facebook_url": "",
    "website_url": "",
    "google_maps_url": "https://maps.app.goo.gl/w3bUxMLBWFF1THb78",
    "latitude": "",
    "longitude": "",
    "coordinate_status": "pending_verify",
    "open_time": "",
    "fee": "",
    "cover_image_url": "",
    "gallery_image_urls": [],
    "video_url": "",
    "tags": [],
    "recommended_duration": "",
    "best_time": "",
    "nearby_places": [],
    "reviews_summary": {
      "average_rating": 0,
      "review_count": 0
    }
  },
  "message": "success"
}
```

### Error

ถ้าไม่พบข้อมูล:

```json
{
  "ok": false,
  "error": {
    "code": "NOT_FOUND",
    "message": "ไม่พบสถานที่นี้"
  }
}
```

---

## 6.5 `getMapPlaces`

ใช้โหลดข้อมูลสำหรับแผนที่โดยเฉพาะ

### Request

```text
GET ?action=getMapPlaces&category=all&route=main&lang=th
```

### Query Parameters

| Parameter | Required | Example | Description |
|---|---:|---|---|
| `category` | no | `nature` | กรองหมวด |
| `route` | no | `main` | ถ้า `main` ให้เน้นเส้นทางหลัก 4 จุด |
| `district` | no | `ban_ta_khun` | กรองอำเภอ |
| `lang` | no | `th` | ภาษา |

### Response

```json
{
  "ok": true,
  "data": {
    "places": [
      {
        "place_id": "BTK-001",
        "name": "วิสาหกิจชุมชนท่องเที่ยวเขื่อนรัชชประภา",
        "category": "community_tourism",
        "district": "ban_ta_khun",
        "route_group": "main_point_1",
        "latitude": 0,
        "longitude": 0,
        "google_maps_url": "https://maps.app.goo.gl/w3bUxMLBWFF1THb78",
        "phone": "083 789 4493",
        "cover_image_url": "",
        "is_main_route_point": true,
        "sort_order": 1
      }
    ],
    "main_route": {
      "route_id": "ROUTE-001",
      "place_ids": ["BTK-001", "BTK-002", "BTK-003", "BTK-004"]
    }
  },
  "message": "success"
}
```

### Rules

- ส่งเฉพาะสถานที่ที่มี latitude และ longitude สำหรับการปักหมุด
- ถ้าไม่มีพิกัด ไม่ต้องส่งใน `places` ของแผนที่
- เส้นทางหลักต้องเรียงตาม `sort_order` หรือข้อมูลใน `route_places`

---

## 6.6 `getRoutes`

ใช้โหลดรายการเส้นทางท่องเที่ยว

### Request

```text
GET ?action=getRoutes&featured=true&lang=th
```

### Query Parameters

| Parameter | Required | Example |
|---|---:|---|
| `featured` | no | `true` |
| `style` | no | `nature` |
| `lang` | no | `th` |

### Response

```json
{
  "ok": true,
  "data": {
    "items": [
      {
        "route_id": "ROUTE-001",
        "name": "เส้นทางเที่ยวบ้านตาขุน 4 จุดหลัก",
        "short_description": "เส้นทางแนะนำจากเขื่อนสู่ชุมชน",
        "duration": "1 วัน",
        "travel_style": ["nature", "community", "photo"],
        "cover_image_url": "",
        "is_featured": true
      }
    ],
    "total": 1
  },
  "message": "success"
}
```

---

## 6.7 `getRouteDetail`

ใช้โหลดรายละเอียดเส้นทางและสถานที่ในเส้นทาง

### Request

```text
GET ?action=getRouteDetail&route_id=ROUTE-001&lang=th
```

### Response

```json
{
  "ok": true,
  "data": {
    "route_id": "ROUTE-001",
    "name": "เส้นทางเที่ยวบ้านตาขุน 4 จุดหลัก",
    "description": "",
    "duration": "1 วัน",
    "travel_style": ["nature", "community", "photo"],
    "cover_image_url": "",
    "places": [
      {
        "place_id": "BTK-001",
        "stop_order": 1,
        "name": "วิสาหกิจชุมชนท่องเที่ยวเขื่อนรัชชประภา",
        "short_description": "",
        "phone": "083 789 4493",
        "google_maps_url": "https://maps.app.goo.gl/w3bUxMLBWFF1THb78",
        "latitude": "",
        "longitude": "",
        "cover_image_url": ""
      }
    ]
  },
  "message": "success"
}
```

### Rules

- รายการ `places` ต้องเรียงตาม `route_places.stop_order`
- หน้า Route Detail ใช้ข้อมูลนี้สร้าง Timeline

---

## 6.8 `getProducts`

ใช้โหลดสินค้าและบริการชุมชน

### Request

```text
GET ?action=getProducts&category=honey&district=ban_ta_khun&keyword=น้ำผึ้ง&page=1&page_size=20&lang=th
```

### Query Parameters

| Parameter | Required | Example |
|---|---:|---|
| `category` | no | `honey` |
| `district` | no | `ban_ta_khun` |
| `related_place_id` | no | `BTK-003` |
| `keyword` | no | `น้ำผึ้ง` |
| `featured` | no | `true` |
| `page` | no | `1` |
| `page_size` | no | `20` |
| `lang` | no | `th` |

### Response

```json
{
  "ok": true,
  "data": {
    "items": [
      {
        "product_id": "PROD-001",
        "name": "น้ำผึ้งพรุไทย ฮันนี่บี",
        "category": "honey",
        "producer_name": "วิสาหกิจชุมชนพรุไทย ฮันนี่บี",
        "related_place_id": "BTK-003",
        "description": "",
        "price_range": "",
        "phone": "081 396 8145",
        "contact_url": "",
        "google_maps_url": "https://maps.app.goo.gl/s8xAKHfxqCozuhEX7",
        "image_url": "",
        "is_featured": true
      }
    ],
    "total": 1
  },
  "message": "success"
}
```

---

## 6.9 `getProductDetail`

ใช้โหลดรายละเอียดสินค้า/บริการ

### Request

```text
GET ?action=getProductDetail&product_id=PROD-001&lang=th
```

### Response

```json
{
  "ok": true,
  "data": {
    "product_id": "PROD-001",
    "name": "น้ำผึ้งพรุไทย ฮันนี่บี",
    "category": "honey",
    "producer_name": "วิสาหกิจชุมชนพรุไทย ฮันนี่บี",
    "related_place": {
      "place_id": "BTK-003",
      "name": "วิสาหกิจชุมชนพรุไทย ฮันนี่บี"
    },
    "description": "",
    "price_range": "",
    "phone": "081 396 8145",
    "contact_url": "",
    "google_maps_url": "https://maps.app.goo.gl/s8xAKHfxqCozuhEX7",
    "latitude": "",
    "longitude": "",
    "image_url": "",
    "tags": []
  },
  "message": "success"
}
```

---

## 6.10 `getEvents`

ใช้โหลดรายการกิจกรรม

### Request

```text
GET ?action=getEvents&status=upcoming&type=festival&month=2026-08&lang=th
```

### Query Parameters

| Parameter | Required | Example | Description |
|---|---:|---|---|
| `status` | no | `upcoming` | `upcoming`, `past`, `all` |
| `type` | no | `festival` | ประเภทกิจกรรม |
| `month` | no | `2026-08` | เดือน |
| `featured` | no | `true` | กิจกรรมเด่น |
| `lang` | no | `th` | ภาษา |

### Response

```json
{
  "ok": true,
  "data": {
    "items": [
      {
        "event_id": "EVT-001",
        "title": "กิจกรรมเปิดเส้นทางท่องเที่ยวบ้านตาขุน",
        "event_type": "launch",
        "event_date": "2026-08-01",
        "start_time": "10:00",
        "end_time": "16:00",
        "location": "ตลาดคลองแสง",
        "image_url": "",
        "contact_name": "",
        "contact_phone": "",
        "register_url": ""
      }
    ],
    "total": 1
  },
  "message": "success"
}
```

---

## 6.11 `getEventDetail`

ใช้โหลดรายละเอียดกิจกรรม

### Request

```text
GET ?action=getEventDetail&event_id=EVT-001&lang=th
```

### Response

```json
{
  "ok": true,
  "data": {
    "event_id": "EVT-001",
    "title": "กิจกรรมเปิดเส้นทางท่องเที่ยวบ้านตาขุน",
    "event_type": "launch",
    "event_date": "2026-08-01",
    "start_time": "10:00",
    "end_time": "16:00",
    "location": "ตลาดคลองแสง",
    "description": "",
    "image_url": "",
    "contact_name": "",
    "contact_phone": "",
    "register_url": "",
    "google_maps_url": "",
    "latitude": "",
    "longitude": ""
  },
  "message": "success"
}
```

---

## 6.12 `getGallery`

ใช้โหลดแกลเลอรีภาพและวิดีโอ

### Request

```text
GET ?action=getGallery&category=dam_lake&related_place_id=BTK-001&lang=th
```

### Query Parameters

| Parameter | Required | Example |
|---|---:|---|
| `category` | no | `dam_lake` |
| `media_type` | no | `image` |
| `related_place_id` | no | `BTK-001` |
| `lang` | no | `th` |

### Response

```json
{
  "ok": true,
  "data": {
    "items": [
      {
        "media_id": "GAL-001",
        "title": "ทะเลสาบเชี่ยวหลาน",
        "media_type": "image",
        "category": "dam_lake",
        "related_place_id": "BTK-001",
        "image_url": "",
        "video_url": "",
        "thumbnail_url": "",
        "caption": "",
        "credit": ""
      }
    ],
    "total": 1
  },
  "message": "success"
}
```

---

## 6.13 `getReviews`

ใช้โหลดรีวิวที่ผ่านการอนุมัติแล้วของสถานที่

### Request

```text
GET ?action=getReviews&place_id=BTK-001&page=1&page_size=10
```

### Query Parameters

| Parameter | Required | Example |
|---|---:|---|
| `place_id` | yes | `BTK-001` |
| `page` | no | `1` |
| `page_size` | no | `10` |

### Response

```json
{
  "ok": true,
  "data": {
    "items": [
      {
        "review_id": "REV-001",
        "place_id": "BTK-001",
        "reviewer_name": "นักท่องเที่ยว",
        "is_anonymous": false,
        "rating": 5,
        "comment": "วิวสวยมาก",
        "admin_reply": "",
        "created_at": "2026-07-11 10:00:00"
      }
    ],
    "summary": {
      "average_rating": 5,
      "review_count": 1
    },
    "total": 1
  },
  "message": "success"
}
```

### Rules

- แสดงเฉพาะ `status = approved`
- ถ้า `is_anonymous = true` ให้แสดงชื่อเป็น `นักท่องเที่ยว`

---

## 6.14 `submitReview`

ใช้ส่งรีวิวใหม่จากผู้ใช้ทั่วไป

### Request

```text
POST
```

```json
{
  "action": "submitReview",
  "payload": {
    "place_id": "BTK-001",
    "reviewer_name": "โอ๋",
    "is_anonymous": false,
    "rating": 5,
    "comment": "วิวสวยมาก เดินทางสะดวก"
  }
}
```

### Validation

| Field | Rule |
|---|---|
| `place_id` | required; converted to text, trimmed, then must match `^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$` |
| `rating` | required JSON number; integer 1–5 (numeric strings and booleans are rejected) |
| `comment` | required JSON string; trimmed value must contain 1–1,000 Unicode code points and at most 4,000 UTF-8 bytes |
| `reviewer_name` | optional JSON string; omission defaults to `""`; an explicit empty string is valid; trimmed value may contain 0–20,000 Unicode code points and at most 80,000 UTF-8 bytes; a present non-string including `null` is rejected |
| `is_anonymous` | optional JSON boolean; omission defaults to `false`; strings/numbers are rejected |

`comment` and `reviewer_name` reject NUL and malformed UTF-16. Direct leading
`=`, `+`, `-`, and `@` are accepted, encoded for the Sheet, and read back as
the original text. Inputs beginning `'=`, `'+`, `'-`, or `'@` are rejected as
ambiguous before acquiring the write lock. Validation failures return
`VALIDATION_ERROR` and perform no entity write. A valid request whose
authoritative Place is absent or not `published` returns `NOT_FOUND` without
writing. Lock/dependency/write exceptions are exposed only through the
Router's safe server-error envelope; submission is never retried
automatically.

### Response

```json
{
  "ok": true,
  "data": {
    "review_id": "REV-001",
    "status": "pending"
  },
  "message": "ส่งรีวิวแล้ว รอตรวจสอบก่อนเผยแพร่"
}
```

### Rules

- รีวิวใหม่ต้องบันทึกเป็น `pending`
- ห้ามแสดงรีวิวทันที
- ใช้ Lock Service ขณะบันทึก

---

## 6.15 `searchAll`

ใช้ค้นหารวมจากสถานที่ สินค้า กิจกรรม และเส้นทาง

### Request

```text
GET ?action=searchAll&keyword=น้ำผึ้ง&lang=th
```

### Response

```json
{
  "ok": true,
  "data": {
    "places": [],
    "products": [],
    "events": [],
    "routes": [],
    "total": 0
  },
  "message": "success"
}
```

### Rules

- ค้นเฉพาะ `places`, `products`, `events` และ `routes`
- ไม่ค้น `gallery`, `reviews`, `categories`, `settings` หรือ `trip_templates`
- ใช้เฉพาะข้อมูล `status = published` ผ่าน public builder ของแต่ละ domain
- ไม่รองรับ pagination, domain/type filter, partial response, warning, `type` หรือ `detail_url`
- จำกัดผลลัพธ์สูงสุด 10 รายการต่อ domain หลัง matching และ deduplication
- `total` คือจำนวน valid unique matches จากทุก domain ก่อนจำกัด 10 รายการ

### Keyword Normalization

- `keyword` ที่ missing, ว่าง หรือมีเฉพาะ whitespace ต้องคืน empty success โดยไม่อ่าน Sheets
- แปลงค่าเป็น string อย่างปลอดภัย แล้ว normalize เป็น Unicode NFC
- trim และ collapse whitespace ต่อเนื่องเป็นช่องว่างเดียว
- ความยาวสูงสุด 100 Unicode code points; ห้ามนับด้วย UTF-16 `length`
- keyword ตั้งแต่ 101 Unicode code points ต้องคืน `VALIDATION_ERROR`
- ห้ามสร้าง regular expression จาก user input

### Language

- `lang=en` ใช้ภาษาอังกฤษ
- `lang` ที่ missing, `th` หรือค่าอื่นใช้ภาษาไทย
- cache key ใช้ effective language เท่านั้น

### Matching and Ordering

- ใช้ normalized substring matching เท่านั้น
- ภาษาอังกฤษค้นแบบ case-insensitive; ภาษาไทยค้นแบบ substring
- normalize Unicode NFC และ whitespace ทั้ง query และ searchable text
- ไม่มี scoring, weighting, boost หรือ cross-domain ranking
- รักษาลำดับ public builder เดิมของแต่ละ domain เพื่อให้ผล deterministic และ stable

Searchable fields ต้องมาจาก public builder projection ที่มีอยู่เท่านั้น:

- Places: `name`, `name_th`, `name_en`, `short_description`, `district`, `category`, `route_group`
- Routes: `name`, `short_description`, `duration`, `travel_style`
- Products: `name`, `description`, `producer_name`, `category`
- Events: `title`, `location`, `event_type`

ถ้า field optional ไม่มีใน item ให้ข้าม และ flatten `travel_style` เฉพาะเมื่อเป็น array ของ strings

### Exact Result Projections

| Section | Exact fields |
|---|---|
| `places` | `place_id`, `name`, `short_description`, `category`, `district`, `cover_image_url` |
| `products` | `product_id`, `name`, `description`, `category`, `producer_name`, `image_url` |
| `events` | `event_id`, `title`, `event_type`, `event_date`, `start_time`, `end_time`, `location`, `image_url` |
| `routes` | `route_id`, `name`, `short_description`, `duration`, `travel_style`, `cover_image_url` |

- ห้ามส่ง status, timestamp หรือ internal fields
- Event รวม past, current และ upcoming เมื่อ `event_date` ถูกต้อง; event วันที่ไม่ถูกต้องต้องถูกตัดออก
- malformed public projection ต้องถูกตัดออกหรือทำให้ builder validation fail อย่างปลอดภัย
- duplicate ID ภายใน domain ใช้ valid item แรก; ID ข้าม domain แยก namespace
- deduplication ต้องปลอดภัยกับ prototype-like IDs และห้าม mutate source

### Builder and Failure Rules

- ต้อง reuse `buildPlacesResponse_`, `RouteService_buildRoutesResponse_`, `ProductService_buildProductsResponse_` และ `EventService_buildEventsResponse_`
- ห้ามเรียก cached public endpoint functions
- อ่านแต่ละ Sheet เพียงครั้งเดียวต่อ cache miss
- Places และ Products ต้องรวบรวม builder pages ทั้งหมดจาก rows เดิม โดยใช้ `page_size` ไม่เกิน 100 และมี infinite-loop guard
- read, build หรือ shape validation ของ domain ใดล้มเหลว ต้องคืน safe `SERVER_ERROR` ทั้ง request
- ห้ามคืน partial response, warning หรือ cache error response

### Cache

- ใช้ Cache Service TTL 300 วินาที
- key คือ `public:searchAll:keyword=<canonical-query>:lang=<th|en>`
- canonical query ใช้ NFC, collapsed whitespace และ deterministic lowercase ที่ไม่ขึ้นกับ locale
- cached response ต้องมี exact envelope/data keys, exact four arrays และ exact item fields/types
- แต่ละ section ต้องมีไม่เกิน 10 items และ unique IDs
- `total` ต้องเป็น non-negative integerและไม่น้อยกว่าจำนวน items ที่คืน
- malformed JSON, missing/extra fields หรือ invalid values ต้อง reload จาก source
- Cache Service failure ต้อง fallback ไป source และ error response ต้องไม่ถูก cache

---

## 7. Admin API

Milestone 6 เพิ่มเฉพาะ `adminLogin`, `adminValidateSession` และ `adminLogout` เป็น Admin auth actions ทั้งสามเป็น POST only และรับ credential/token ผ่าน JSON POST body only. GET never accepts Admin tokens or Admin actions; this milestone defines no token in query/URL, no Authorization header contract และ no cookie auth token

`admin_sessions` เป็น authoritative source ทุก protected request. Raw token อยู่ได้เฉพาะ successful login response และ browser `sessionStorage`; server เก็บ SHA-256 token hash เท่านั้น

Error contract สำหรับ Admin auth:

- `VALIDATION_ERROR`: malformed non-credential request shape หรือ malformed logout token
- `UNAUTHORIZED`: credential/session mismatch ทุกแบบ
- `RATE_LIMITED`: authentication attempt budget เกินกำหนด
- `SERVER_ERROR`: configuration, schema, lock, crypto หรือ unexpected failure
- `FORBIDDEN`: reserved for future authorized-role checks หลัง session ถูกต้องเท่านั้น ไม่ใช้กับ login mismatch

`unknown username`, `wrong password`, `inactive Admin`, `deleted Admin`, `malformed stored credential state` และ `duplicate matching username` ต้องใช้ same generic `UNAUTHORIZED` with no account-existence detail หรือ internal verification detail

ไม่มี registration endpoint และ setup/bootstrap/benchmark functions ไม่ใช่ HTTP actions. Dashboard/CRUD sections หลัง auth contracts เป็น future API design และไม่ได้ถูกเพิ่มใน Router โดย Milestone 6

---

## 7.1 `adminLogin`

ใช้เข้าสู่ระบบ Admin ด้วย username-only identifier ผ่าน POST only

### Request

```json
{
  "action": "adminLogin",
  "payload": {
    "username": "<username>",
    "password": "<password>"
  }
}
```

### Response

```json
{
  "ok": true,
  "data": {
    "admin": {
      "admin_id": "ADM-123e4567-e89b-12d3-a456-426614174000",
      "username": "operator",
      "display_name": "ผู้ดูแลระบบ",
      "role": "super_admin"
    },
    "token": "<raw-token-returned-once>",
    "expires_at": "2026-08-08T12:30:00.000Z"
  },
  "message": "เข้าสู่ระบบสำเร็จ"
}
```

### Error

```json
{
  "ok": false,
  "error": {
    "code": "UNAUTHORIZED",
    "message": "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง"
  }
}
```

### Rules

- canonicalize username ด้วย trim/lowercase; `email` ไม่ใช่ login identifier
- password ใช้ตามที่กรอกโดยไม่ normalize หรือ case-fold และตรวจเพดาน code point/UTF-8 ก่อน hash
- raw token ออกเฉพาะ successful response หลัง complete session row ถูก append สำเร็จ
- `admin` เป็น safe projection exactly `admin_id`, `username`, `display_name`, `role`; ห้าม expose `email`, `status`, `password_algorithm`, `password_hash`, `password_salt`, `password_iterations`
- expiry เป็น immutable `created_at + 28,800,000` ms

---

## 7.2 `adminLogout`

ใช้ revoke server session ผ่าน POST only

### Request

```json
{
  "action": "adminLogout",
  "token": "<43-character-base64url-token>"
}
```

### Response

```json
{
  "ok": true,
  "data": {},
  "message": "ออกจากระบบแล้ว"
}
```

Validly shaped repeated logout ต้อง safe และ idempotent: session ที่ revoked/expired/unknown แล้วตอบ success แบบเดียวกันเพื่อไม่สร้าง token-validity oracle

The server hashes the submitted raw token and looks up the matching session row. The matching session row remains in `admin_sessions`: logout sets `revoked_at`, does not delete the row, and does not clear `token_hash`. It also does not remove `session_id`, `admin_id`, `created_at`, `expires_at`, or `last_seen_at`. Repeated logout for an already revoked, expired, or absent well-formed token remains safe and idempotent.

Expired and revoked row retention is audit behavior, not authorization behavior. Authorization rejects revoked and expired rows. `token_hash` is never exposed to the client.

---

## 7.2A `adminValidateSession`

ตรวจ raw token กับ authoritative `admin_sessions` ทุกครั้งและไม่เชื่อ identity/role จาก browser

### Request

```json
{
  "action": "adminValidateSession",
  "token": "<43-character-base64url-token>"
}
```

### Response

```json
{
  "ok": true,
  "data": {
    "admin": {
      "admin_id": "ADM-123e4567-e89b-12d3-a456-426614174000",
      "username": "operator",
      "display_name": "ผู้ดูแลระบบ",
      "role": "super_admin"
    },
    "expires_at": "2026-08-08T12:30:00.000Z"
  },
  "message": "success"
}
```

Response คืน original `expires_at`; there is no renewed expiry, sliding renewal หรือ `last_seen_at` update ใน Milestone 6

---

## 7A. Milestone 6 transport and Router contract

Exact POST action allowlist (Milestone 6 historical; superseded for M7 Place actions by section 21):

```text
submitReview
adminLogin
adminValidateSession
adminLogout
```

`submitReview` retains its existing public POST behavior. The three Admin authentication actions are POST-only and accept credentials or bearer tokens in the POST body only. The browser sends JSON using `text/plain;charset=utf-8`, applies one 12,000 ms timeout, and performs no automatic transport retry. Authentication uses no cookies, no Authorization header, and no query token.

The three request shapes are exact:

```json
{
  "action": "adminLogin",
  "payload": {
    "username": "...",
    "password": "..."
  }
}
```

```json
{
  "action": "adminValidateSession",
  "token": "..."
}
```

```json
{
  "action": "adminLogout",
  "token": "..."
}
```

Successful login and validation return the backend safe Admin projection (`admin_id`, `username`, `display_name`, and `role`) plus the immutable `expires_at`; login additionally returns the one-time raw `token`. The browser deliberately does not persist `username`: `TAKHUN_ADMIN_SESSION` contains exactly `admin_id`, `display_name`, `role`, `token`, and `expires_at`. Password fields, email, token hashes, and session identifiers are never browser response or storage fields. Logout is idempotent and safe for valid, revoked, expired, or absent sessions, and it never returns `token_hash`.

The response envelope remains `{ "ok": true, "data": ... }` or `{ "ok": false, "error": { "code": "...", "message": "..." } }`. Documented backend categories are `VALIDATION_ERROR`, `UNAUTHORIZED`, `RATE_LIMITED`, `SERVER_ERROR`, and `FORBIDDEN`. The browser normalizes an unknown backend code to `SERVER_ERROR`; transport failures use `NETWORK_ERROR`, `TIMEOUT`, `HTTP_ERROR`, or `MALFORMED_RESPONSE` without leaking response bodies or secrets. Existing public GET behavior remains unchanged.

All protected authorization is server-authoritative on every call. Session expiry is an absolute eight-hour deadline: validation does not extend `expires_at`, update `last_seen_at`, or write either auth Sheet.

## 7B. Future Admin CMS API direction

Except for the M7 Place replacement in section 21, sections 7.3 through 7.29 describe future Admin CMS direction. They are not Router actions or implemented CRUD/moderation features in Milestone 6.

---

## 7.3 `adminGetDashboard`

โหลดข้อมูลสรุป Dashboard

### Request

```json
{
  "action": "adminGetDashboard",
  "token": "session-token"
}
```

### Response

```json
{
  "ok": true,
  "data": {
    "total_places": 20,
    "total_routes": 5,
    "total_products": 12,
    "total_events": 3,
    "pending_reviews": 4,
    "total_gallery": 30,
    "latest_reviews": [],
    "upcoming_events": []
  },
  "message": "success"
}
```

---

## 7.4 `adminGetPlaces`

โหลดรายการสถานที่สำหรับ Admin

### Request

```json
{
  "action": "adminGetPlaces",
  "token": "session-token",
  "payload": {
    "keyword": "",
    "district": "",
    "category": "",
    "status": "",
    "page": 1,
    "page_size": 20
  }
}
```

### Response

```json
{
  "ok": true,
  "data": {
    "items": [],
    "total": 0,
    "page": 1,
    "page_size": 20
  },
  "message": "success"
}
```

### Rules

- Admin เห็นได้ทุก status ยกเว้นถ้ากรองเอง
- รองรับ search/filter/pagination

---

## 7.5 `createPlace`

เพิ่มสถานที่

### Request

```json
{
  "action": "createPlace",
  "token": "session-token",
  "payload": {
    "name_th": "วิสาหกิจชุมชนท่องเที่ยวเขื่อนรัชชประภา",
    "name_en": "",
    "district": "ban_ta_khun",
    "province": "สุราษฎร์ธานี",
    "route_group": "main_point_1",
    "category": "community_tourism",
    "short_description_th": "จุดบริการท่องเที่ยวใกล้เขื่อนรัชชประภา",
    "description_th": "",
    "phone": "083 789 4493",
    "google_maps_url": "https://maps.app.goo.gl/w3bUxMLBWFF1THb78",
    "latitude": "",
    "longitude": "",
    "coordinate_status": "pending_verify",
    "cover_image_url": "",
    "status": "published"
  }
}
```

### Validation

| Field | Rule |
|---|---|
| `name_th` | required |
| `district` | required |
| `category` | required |
| `status` | required |
| `latitude` / `longitude` | ถ้ามี ต้องมีคู่กัน |

### Response

```json
{
  "ok": true,
  "data": {
    "place_id": "BTK-001"
  },
  "message": "บันทึกสถานที่เรียบร้อย"
}
```

### Rules

- สร้าง `place_id` อัตโนมัติถ้าไม่ได้ส่งมา
- ใช้ Lock Service
- บันทึก activity log
- clear cache ที่เกี่ยวข้อง

---

## 7.6 `updatePlace`

แก้ไขสถานที่

### Request

```json
{
  "action": "updatePlace",
  "token": "session-token",
  "payload": {
    "place_id": "BTK-001",
    "name_th": "วิสาหกิจชุมชนท่องเที่ยวเขื่อนรัชชประภา",
    "status": "published"
  }
}
```

### Response

```json
{
  "ok": true,
  "data": {
    "place_id": "BTK-001"
  },
  "message": "แก้ไขสถานที่เรียบร้อย"
}
```

### Rules

- ต้องมี `place_id`
- ถ้าไม่พบให้ส่ง `NOT_FOUND`
- อัปเดต `updated_at`
- clear cache ที่เกี่ยวข้อง

---

## 7.7 `deletePlace`

ลบสถานที่แบบ soft delete

### Request

```json
{
  "action": "deletePlace",
  "token": "session-token",
  "payload": {
    "place_id": "BTK-001"
  }
}
```

### Response

```json
{
  "ok": true,
  "data": {
    "place_id": "BTK-001",
    "status": "deleted"
  },
  "message": "ลบสถานที่เรียบร้อย"
}
```

### Rules

- ไม่ลบ row จริง
- เปลี่ยน `status = deleted`
- clear cache

---

## 7.8 `adminGetRoutes`

โหลดรายการเส้นทางสำหรับ Admin

### Request

```json
{
  "action": "adminGetRoutes",
  "token": "session-token",
  "payload": {
    "keyword": "",
    "status": "",
    "page": 1,
    "page_size": 20
  }
}
```

### Response

```json
{
  "ok": true,
  "data": {
    "items": [],
    "total": 0
  },
  "message": "success"
}
```

---

## 7.9 `createRoute`

เพิ่มเส้นทาง

### Request

```json
{
  "action": "createRoute",
  "token": "session-token",
  "payload": {
    "name_th": "เส้นทางเที่ยวบ้านตาขุน 4 จุดหลัก",
    "name_en": "",
    "short_description_th": "เส้นทางแนะนำจากเขื่อนสู่ชุมชน",
    "description_th": "",
    "duration": "1 วัน",
    "travel_style": ["nature", "community", "photo"],
    "place_ids": ["BTK-001", "BTK-002", "BTK-003", "BTK-004"],
    "status": "published"
  }
}
```

### Response

```json
{
  "ok": true,
  "data": {
    "route_id": "ROUTE-001"
  },
  "message": "บันทึกเส้นทางเรียบร้อย"
}
```

### Rules

- บันทึกข้อมูลลง `routes`
- บันทึกความสัมพันธ์ลง `route_places`
- `place_ids` ต้องเรียงตามลำดับเส้นทาง
- clear cache

---

## 7.10 `updateRoute`

แก้ไขเส้นทาง

### Request

```json
{
  "action": "updateRoute",
  "token": "session-token",
  "payload": {
    "route_id": "ROUTE-001",
    "name_th": "เส้นทางเที่ยวบ้านตาขุน 4 จุดหลัก",
    "place_ids": ["BTK-001", "BTK-002", "BTK-003", "BTK-004"],
    "status": "published"
  }
}
```

### Response

```json
{
  "ok": true,
  "data": {
    "route_id": "ROUTE-001"
  },
  "message": "แก้ไขเส้นทางเรียบร้อย"
}
```

---

## 7.11 `deleteRoute`

ลบเส้นทางแบบ soft delete

### Request

```json
{
  "action": "deleteRoute",
  "token": "session-token",
  "payload": {
    "route_id": "ROUTE-001"
  }
}
```

### Response

```json
{
  "ok": true,
  "data": {
    "route_id": "ROUTE-001",
    "status": "deleted"
  },
  "message": "ลบเส้นทางเรียบร้อย"
}
```

---

## 7.12 `adminGetProducts`

โหลดสินค้า/บริการสำหรับ Admin

### Request

```json
{
  "action": "adminGetProducts",
  "token": "session-token",
  "payload": {
    "keyword": "",
    "category": "",
    "status": "",
    "page": 1,
    "page_size": 20
  }
}
```

### Response

```json
{
  "ok": true,
  "data": {
    "items": [],
    "total": 0
  },
  "message": "success"
}
```

---

## 7.13 `createProduct`

เพิ่มสินค้า/บริการ

### Request

```json
{
  "action": "createProduct",
  "token": "session-token",
  "payload": {
    "name_th": "น้ำผึ้งพรุไทย ฮันนี่บี",
    "name_en": "",
    "category": "honey",
    "producer_name": "วิสาหกิจชุมชนพรุไทย ฮันนี่บี",
    "related_place_id": "BTK-003",
    "description_th": "",
    "price_range": "",
    "phone": "081 396 8145",
    "contact_url": "",
    "image_url": "",
    "status": "published"
  }
}
```

### Response

```json
{
  "ok": true,
  "data": {
    "product_id": "PROD-001"
  },
  "message": "บันทึกสินค้าเรียบร้อย"
}
```

---

## 7.14 `updateProduct`

แก้ไขสินค้า/บริการ

```json
{
  "action": "updateProduct",
  "token": "session-token",
  "payload": {
    "product_id": "PROD-001",
    "name_th": "น้ำผึ้งพรุไทย ฮันนี่บี",
    "status": "published"
  }
}
```

---

## 7.15 `deleteProduct`

ลบสินค้า/บริการแบบ soft delete

```json
{
  "action": "deleteProduct",
  "token": "session-token",
  "payload": {
    "product_id": "PROD-001"
  }
}
```

---

## 7.16 `adminGetEvents`

โหลดกิจกรรมสำหรับ Admin

```json
{
  "action": "adminGetEvents",
  "token": "session-token",
  "payload": {
    "keyword": "",
    "status": "",
    "page": 1,
    "page_size": 20
  }
}
```

---

## 7.17 `createEvent`

เพิ่มกิจกรรม

```json
{
  "action": "createEvent",
  "token": "session-token",
  "payload": {
    "title_th": "กิจกรรมเปิดเส้นทางท่องเที่ยวบ้านตาขุน",
    "title_en": "",
    "event_type": "launch",
    "event_date": "2026-08-01",
    "start_time": "10:00",
    "end_time": "16:00",
    "location_th": "ตลาดคลองแสง",
    "description_th": "",
    "image_url": "",
    "contact_name": "",
    "contact_phone": "",
    "register_url": "",
    "status": "published"
  }
}
```

---

## 7.18 `updateEvent`

แก้ไขกิจกรรม

```json
{
  "action": "updateEvent",
  "token": "session-token",
  "payload": {
    "event_id": "EVT-001",
    "title_th": "กิจกรรมเปิดเส้นทางท่องเที่ยวบ้านตาขุน",
    "status": "published"
  }
}
```

---

## 7.19 `deleteEvent`

ลบกิจกรรมแบบ soft delete

```json
{
  "action": "deleteEvent",
  "token": "session-token",
  "payload": {
    "event_id": "EVT-001"
  }
}
```

---

## 7.20–7.23 Admin Reviews API

Admin Reviews uses literal body-only `POST` requests. Every request is exactly
`{"action", "token", "payload"}`; session authority is checked server-side.
The client sends each mutation once and never retries automatically.

### Permissions and lifecycle

| Action | super_admin | editor | reviewer | viewer |
|---|---:|---:|---:|---:|
| `adminGetReviews`, `adminGetReviewDetail` | yes | yes | yes | yes |
| `approveReview`, `hideReview` | yes | yes | yes | no |
| `replyReview`, `clearReviewReply` | yes | yes | no | no |
| `deleteReview` | yes | no | no | no |

- approve: `pending`/`hidden` → `approved`; related Place must be `published`
- hide: `pending`/`approved` → `hidden`
- reply/clear/delete: any non-`deleted` review; clear requires an existing reply
- `deleted` is readable and terminal

### List request and response

`payload` accepts only `keyword`, `status`, `place_id`, `page`, and
`page_size`. Defaults are page 1 and page size 20; maximum page size is 100.

```json
{
  "action": "adminGetReviews",
  "token": "session-token",
  "payload": { "keyword": "lake", "status": "pending", "place_id": "", "page": 1, "page_size": 20 }
}
```

```json
{
  "ok": true,
  "data": {
    "items": [],
    "page": 1,
    "page_size": 20,
    "total": 0,
    "total_pages": 0,
    "warning": null
  },
  "message": "success"
}
```

Invalid legacy rows and every row sharing a duplicate `review_id` are excluded
before filtering and pagination. `total` and `total_pages` count only valid,
unambiguous rows. When anything is excluded, `warning` is exactly:

```json
{ "code": "SKIPPED_INVALID_REVIEWS", "skipped_count": 3 }
```

Rows are never repaired or deleted automatically.

### Detail request

```json
{
  "action": "adminGetReviewDetail",
  "token": "session-token",
  "payload": { "review_id": "REV-001" }
}
```

List items and detail responses contain exactly `review_id`, `place_id`,
`reviewer_name` (which may be empty), `is_anonymous`, `rating`, `comment`,
`admin_reply`, `status`, `created_at`, `updated_at`, `approved_at`,
`approved_by`, and `revision`. A missing target is `NOT_FOUND`; an invalid or
duplicate target fails closed as `SERVER_ERROR` and is never mutated.

### Mutation requests and response

All mutation payloads contain exactly `review_id` and `expected_revision`.
`replyReview` additionally requires `admin_reply`; clear uses its own endpoint
and accepts no reply value.

```json
{ "action": "approveReview", "token": "session-token", "payload": { "review_id": "REV-001", "expected_revision": "r1-<64 lowercase hex>" } }
```

```json
{ "action": "replyReview", "token": "session-token", "payload": { "review_id": "REV-001", "expected_revision": "r1-<64 lowercase hex>", "admin_reply": "ขอบคุณ" } }
```

A mutation response contains the exact detail projection plus `audit_status`,
which is `recorded` or `unconfirmed`. `unconfirmed` means the entity write was
verified but the audit append was not confirmed; it remains successful and
must not be resent automatically.

### Revision, reply, and error contract

`revision` hashes every persisted Review field after Date/string timestamp
canonicalization. Under the script lock, each successful mutation sets
`updated_at` to the later of the wall-clock second or one second after the
stored value. It increases strictly across same-second and ABA cycles without
adding a schema column.

Replies contain 1–2,000 Unicode code points and at most 8,000 UTF-8 bytes.
NUL, malformed UTF-16, and `'=`, `'+`, `'-`, `'@` are rejected before write.
Direct `=`, `+`, `-`, and `@` prefixes round-trip exactly.

Normal errors are exactly `{"ok":false,"error":{"code","message"}}`.
Applicable codes are `UNAUTHORIZED`, `FORBIDDEN`, `VALIDATION_ERROR`,
`NOT_FOUND`, `CONFLICT`, `INVALID_TRANSITION`, `CONTENT_LOCK`, and
`SERVER_ERROR`. `CONTENT_LOCK` is not automatically retried. An unverified
write is instead exact `OUTCOME_UNKNOWN` with `retryable:false` and the
requested `review_id`; clients reload and reconcile without resending.

---

## 7.24 `adminGetGallery`

โหลดแกลเลอรีสำหรับ Admin

```json
{
  "action": "adminGetGallery",
  "token": "session-token",
  "payload": {
    "category": "",
    "media_type": "",
    "status": "",
    "page": 1,
    "page_size": 20
  }
}
```

---

## 7.25 `createGalleryItem`

เพิ่มรูปภาพจาก approved manifest เท่านั้น (ไม่รองรับการสร้างวิดีโอ)

```json
{
  "action": "createGalleryItem",
  "token": "session-token",
  "payload": {
    "media_id": "gallery-dam-lake-001",
    "title_th": "ทะเลสาบเชี่ยวหลาน",
    "title_en": "",
    "category": "dam_lake",
    "related_place_id": "BTK-001",
    "caption_th": "",
    "caption_en": "",
    "credit": "",
    "sort_order": 0
  }
}
```

---

## 7.26 `updateGalleryItem`

แก้ไขเนื้อหารูปภาพ; วิดีโอเดิมเปลี่ยนได้เฉพาะ lifecycle

```json
{
  "action": "updateGalleryItem",
  "token": "session-token",
  "payload": {
    "media_id": "gallery-dam-lake-001",
    "expected_revision": "r1-0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
    "title_th": "ทะเลสาบเชี่ยวหลาน",
    "status": "published"
  }
}
```

---

## 7.27 `deleteGalleryItem`

ลบรูปภาพ/วิดีโอแบบ soft delete

```json
{
  "action": "deleteGalleryItem",
  "token": "session-token",
  "payload": {
    "media_id": "gallery-dam-lake-001",
    "expected_revision": "r1-0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
  }
}
```

---

## 7.28 `adminGetSettings`

โหลดค่าตั้งค่าระบบสำหรับ Admin

```json
{
  "action": "adminGetSettings",
  "token": "session-token"
}
```

---

## 7.29 `updateSettings`

แก้ไขค่าตั้งค่าระบบ

```json
{
  "action": "updateSettings",
  "token": "session-token",
  "payload": {
    "site_name": "Takhun Trip",
    "site_slogan_th": "เที่ยวตาขุน ครบในทริปเดียว",
    "site_slogan_en": "Discover Ta Khun in One Trip",
    "main_email": "oh2daycreative@gmail.com",
    "main_phone": "",
    "facebook_url": "",
    "line_url": "",
    "logo_url": "",
    "hero_image_url": "",
    "reviews_enabled": true,
    "events_enabled": true
  }
}
```

---

## 8. Categories API

## 8.1 `getCategories`

ใช้โหลดหมวดหมู่สำหรับ Public และ Admin

### Request

```text
GET ?action=getCategories&type=place&lang=th
```

### Response

```json
{
  "ok": true,
  "data": {
    "items": [
      {
        "category_id": "CAT-PLACE-NATURE",
        "category_type": "place",
        "name": "ธรรมชาติ",
        "icon": "leaf",
        "color": "#22C55E"
      }
    ]
  },
  "message": "success"
}
```

---

## 9. Trip Planner API

Trip Planner รุ่นแรกสามารถทำงานบน Frontend ด้วย `trip_templates` และ Local Storage

## 9.1 `getTripTemplates`

โหลดแผนทริปสำเร็จรูป

### Request

```text
GET ?action=getTripTemplates&duration_type=one_day&style=nature&lang=th
```

### Response

```json
{
  "ok": true,
  "data": {
    "items": [
      {
        "template_id": "TRIP-001",
        "name": "เที่ยวบ้านตาขุน 1 วัน",
        "duration_type": "one_day",
        "travel_style": ["nature", "photo", "community"],
        "place_ids": ["BTK-001", "BTK-002", "BTK-003", "BTK-004"],
        "places": [],
        "description": "",
        "cover_image_url": ""
      }
    ],
    "total": 1
  },
  "message": "success"
}
```

---

## 10. File / Image Handling

รุ่นแรกแนะนำให้ใช้ URL จาก Google Drive หรือแหล่งเก็บไฟล์ที่กำหนดไว้ก่อน ยังไม่ต้องทำระบบอัปโหลดซับซ้อน

### 10.1 Image URL Rules

- ให้เก็บเป็น `cover_image_url`, `image_url`, `gallery_image_urls`
- ถ้าเป็นหลายรูป ใช้ `|` คั่นใน Google Sheets
- Frontend แปลงเป็น array ก่อนใช้งาน
- ต้องมี fallback image ถ้าไม่มีรูป

### 10.2 Optional Future API: `uploadImage`

ยังไม่บังคับใน MVP

ถ้าจะทำภายหลัง:

```json
{
  "action": "uploadImage",
  "token": "session-token",
  "payload": {
    "file_name": "place.jpg",
    "mime_type": "image/jpeg",
    "base64": "..."
  }
}
```

หมายเหตุ: การอัปโหลด base64 ผ่าน Apps Script อาจมีข้อจำกัดเรื่องขนาดไฟล์ จึงไม่ควรเป็นฟังก์ชันหลักในรุ่นแรก

---

## 11. Authentication and Session

### 11.1 Browser token storage

หลัง login สำเร็จ raw token อยู่เฉพาะ response และ `sessionStorage` key `TAKHUN_ADMIN_SESSION`; ห้ามใช้ local storage, cookie หรือ URL/query. Stored object มี exactly:

```json
{
  "admin_id": "ADM-123e4567-e89b-12d3-a456-426614174000",
  "display_name": "ผู้ดูแลระบบ",
  "role": "super_admin",
  "token": "<43-character-base64url-token>",
  "expires_at": "2026-08-08T12:30:00.000Z"
}
```

### 11.2 Session validation rules

- raw token เป็น 32 bytes / 43-character unpadded base64url; server เก็บเฉพาะ SHA-256 hash
- `admin_sessions` เป็น authoritative ทุก protected request
- lifetime เท่ากับ `ADMIN_SESSION_LIFETIME_MS_ = 28800000`: absolute 8 hours, exact expiry instant ไม่ valid
- `expires_at` immutable, ไม่มี sliding renewal และ `last_seen_at` ไม่ต่ออายุ
- auth timestamps เป็น strict canonical RFC 3339 UTC ไม่ใช้ local Asia/Bangkok display timestamps
- invalid/expired/revoked/malformed session หรือ linked Admin ที่ไม่ active ตอบ generic `UNAUTHORIZED`

### 11.3 Bootstrap boundary

`setupAdminAuthSchema()`, `benchmarkAdminPbkdf2()` และ `bootstrapFirstAdmin()` เป็น editor-only global functions with no Router or public action. There is no public registration หรือ default credential. Operator ต้องรันตามลำดับ setup, benchmark, bootstrap เท่านั้น; create no credential before benchmark passes. First account เป็น `super_admin` และ operator never calculates PBKDF2/hash manually

Bootstrap contract:

- require exact `ADMIN_BOOTSTRAP_ENABLED=true`
- an existing active Admin causes fail closed
- an existing canonical username in any status causes fail closed
- require already initialized and validated auth random state; bootstrap never initializes or resets it
- code สร้าง salt/hash เอง, append และ reread verified source-of-truth row
- after verified success, delete `ADMIN_BOOTSTRAP_USERNAME`, `ADMIN_BOOTSTRAP_DISPLAY_NAME`, `ADMIN_BOOTSTRAP_EMAIL`, `ADMIN_BOOTSTRAP_PASSWORD`, then set `ADMIN_BOOTSTRAP_ENABLED=false`

### 11.4 PBKDF2 benchmark gate

`benchmarkAdminPbkdf2()` เป็น editor-only และไม่ routed. ใช้ fixed non-secret material เท่านั้น โดย `ADMIN_PBKDF2_ITERATIONS_` คงที่ `120000`

Real Apps Script gate ทำ one warm-up plus five measured derivations. Measured runs ต้องเป็น five correct derivations, median ไม่เกิน 3,000 ms, maximum ไม่เกิน 5,000 ms และ `passed=true`. Failure หยุด provisioning/deployment; มี no silent iteration reduction

Benchmark does not depend on production random key, random counter/state, Sheets, or bootstrap credentials และไม่อ่าน/สร้าง credential ใด

---

## 12. Cache Strategy

ใช้ Cache Service กับ Public API ที่อ่านบ่อย

### 12.1 Recommended Cache

| API | Cache Time |
|---|---:|
| `getSettings` | 10 นาที |
| `getHomeData` | 5 นาที |
| `getPlaces` | 5 นาที |
| `getPlaceDetail` | 5 นาที |
| `getMapPlaces` | 5 นาที |
| `getRoutes` | 10 นาที |
| `getRouteDetail` | 10 นาที |
| `getProducts` | 5 นาที |
| `getEvents` | 5 นาที |
| `getGallery` | 10 นาที |
| `getCategories` | 30 นาที |

### 12.2 Clear Cache Rules

ต้อง clear cache เมื่อ Admin ทำ action ต่อไปนี้:

- createPlace
- updatePlace
- deletePlace
- createRoute
- updateRoute
- deleteRoute
- createProduct
- updateProduct
- deleteProduct
- createEvent
- updateEvent
- deleteEvent
- approveReview
- hideReview
- deleteReview
- createGalleryItem
- updateGalleryItem
- deleteGalleryItem
- updateSettings

---

## 13. Lock Strategy

ใช้ Lock Service ทุกครั้งที่เขียนข้อมูล

### 13.1 Required Lock Actions

- submitReview
- createPlace
- updatePlace
- deletePlace
- createRoute
- updateRoute
- deleteRoute
- createProduct
- updateProduct
- deleteProduct
- createEvent
- updateEvent
- deleteEvent
- approveReview
- hideReview
- deleteReview
- createGalleryItem
- updateGalleryItem
- deleteGalleryItem
- updateSettings
- adminLogin ถ้ามีการ update last_login_at

---

## 14. Frontend API Client

ควรมีไฟล์:

```text
public/js/api.js
public/admin/js/admin-api.js
```

### 14.1 Public API Client Example

```javascript
async function apiGet(action, params = {}) {
  const url = new URL(APP_CONFIG.API_URL);
  url.searchParams.set("action", action);

  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "") {
      url.searchParams.set(key, value);
    }
  });

  const response = await fetch(url.toString());
  const result = await response.json();

  if (!result.ok) {
    throw new Error(result.error?.message || "API error");
  }

  return result.data;
}
```

### 14.2 Admin API Client Example

```javascript
async function adminPost(action, payload = {}) {
  const session = getAdminSession();

  const response = await fetch(APP_CONFIG.API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "text/plain;charset=utf-8"
    },
    body: JSON.stringify({
      action,
      token: session?.token || "",
      payload
    })
  });

  const result = await response.json();

  if (!result.ok) {
    throw new Error(result.error?.message || "API error");
  }

  return result.data;
}
```

หมายเหตุ: Google Apps Script Web App บางกรณีมี CORS/Preflight จึงใช้ `Content-Type: text/plain` ได้เพื่อเลี่ยง preflight ในงานเรียบง่าย

---

## 15. Google Apps Script Routing

ควรมี Router กลาง เช่น

```javascript
function handleAction_(action, params, body, context) {
  switch (action) {
    case "getSettings":
      return SettingsService_getPublicSettings();

    case "getHomeData":
      return PublicService_getHomeData(params);

    case "getPlaces":
      return PlaceService_getPlaces(params);

    case "getPlaceDetail":
      return PlaceService_getPlaceDetail(params.place_id, params.lang);

    case "submitReview":
      return submitReview_(body.payload);

    case "adminLogin":
      return adminLogin_(body.payload);

    case "adminValidateSession":
      return adminValidateSession_(body.token);

    case "adminLogout":
      return adminLogout_(body.token);

    case "createPlace":
      AuthService_requireAdmin(context.token);
      return PlaceService_createPlace(body.payload, context);

    default:
      return ApiResponse_error("UNKNOWN_ACTION", "ไม่พบ action ที่เรียก");
  }
}
```

โค้ดด้านบนเป็น contract สำหรับ Router integration task ภายหลัง; Task 3 ยังไม่แก้ runtime Router

---

## 16. Security Rules

1. `adminLogin` is the only Admin auth action without a token; every protected Admin action ต้องตรวจ authoritative session token
2. ห้ามส่ง `password_hash` กลับไป Frontend
3. ห้ามให้ Public API เห็นข้อมูล Admin
4. ห้ามให้ Public API เห็นรีวิว `pending`
5. ต้อง validate input ทุกครั้ง
6. ต้อง sanitize ข้อความก่อนแสดงผล
7. ห้าม eval ข้อมูลจาก API
8. ห้ามเก็บรหัสผ่านจริงใน Local Storage
9. Password hashing ใช้ PBKDF2-HMAC-SHA256 ด้วย `ADMIN_PBKDF2_ITERATIONS_ = 120000`, exact UTF-8 bytes และ no Unicode normalization
10. ข้อมูลที่ไม่จำเป็นไม่ต้องส่งออกไปใน response

---

## 17. Pagination Rules

API ที่มีรายการจำนวนมากควรรองรับ pagination

### 17.1 Request

```text
page=1&page_size=20
```

### 17.2 Defaults

| Parameter | Default |
|---|---:|
| `page` | 1 |
| `page_size` | 20 |
| `max_page_size` | 100 |

---

## 18. Sorting Rules

### 18.1 Public

ค่าเรียงลำดับเริ่มต้น:

- สถานที่: `is_featured desc`, `sort_order asc`, `name_th asc`
- เส้นทาง: `sort_order asc`
- กิจกรรม: `event_date asc`
- สินค้า: `is_featured desc`, `sort_order asc`
- Gallery: `sort_order asc`, `created_at desc`

## M8 Phase A Gallery Admin authority

This section supersedes the older Gallery authoring examples in 7.24–7.27.
The protected POST actions are `adminGetGallery`, `adminGetGalleryDetail`,
`adminGetGalleryMediaOptions`, `createGalleryItem`, `updateGalleryItem`, and
`deleteGalleryItem`. Reads allow all four Admin roles; mutations use the
established writer roles.

List accepts `keyword`, `status`, `media_type`, `category`, `page`, and
`page_size`; Detail accepts exactly `media_id`; Media Options accepts only
`keyword`, `page`, and `page_size`. Media Options returns sanitized manifest
items with `entity_type=gallery` and `role=gallery`.

Create accepts immutable lowercase manifest `media_id` plus exactly
`title_th`, `title_en`, `category`, `related_place_id`, `caption_th`,
`caption_en`, `credit`, and `sort_order`. It creates an image draft. Update
requires `media_id`, `expected_revision`, and at least one editable field or
status. Delete requires exactly `media_id` and `expected_revision` and performs
a soft delete. URL, path, HTML, and video-authoring keys are rejected.

Canonical categories are `dam_lake`, `mountain_nature`, `community_life`,
`food_fruit`, and `activity_tradition`. Legacy categories remain readable in
Admin and published legacy rows remain visible in unfiltered public reads, but
cannot be newly published. Legacy videos are readable and lifecycle-only.

Mutation results include `audit_status` as `recorded` or `unconfirmed`. A
verified entity write followed by audit uncertainty succeeds as
`unconfirmed`; uncertain entity state returns `OUTCOME_UNKNOWN`,
`retryable:false`, and `media_id` when known. Clients never automatically
retry mutations. Mutation invalidation advances the ContentCache generation,
so old cache keys cannot be reused; the public Gallery TTL remains 600 seconds.

### Gallery lifecycle transitions

| Current status | Allowed next status |
|---|---|
| `draft` | `published`, `archived`, `deleted` |
| `published` | `hidden`, `archived`, `deleted` |
| `hidden` | `draft`, `published`, `archived`, `deleted` |
| `archived` | `draft`, `deleted` |
| `deleted` | `draft` |

All other direct transitions are rejected with `INVALID_TRANSITION`. Legacy
videos are lifecycle-only and cannot transition to `published`.

### Exact sanitized Gallery Admin responses

`adminGetGallery` returns:

```text
data = {
  items: [{
    media_id, title_th, media_type, category, status, revision,
    created_at, updated_at, media_state
  }],
  page, page_size, total, total_pages
}
```

`media_state` is exactly `approved_image` or `legacy_video`. `revision` is
`r1-` followed by 64 lowercase hexadecimal characters. Timestamps are
canonical ISO timestamps or accepted legacy `YYYY-MM-DD HH:mm:ss` values.

`adminGetGalleryDetail` returns the same outer item keys plus:

```text
content = {
  title_th, title_en, media_type, category, related_place_id,
  image_url, video_url, thumbnail_url, caption_th, caption_en,
  credit, sort_order
}
```

The duplicated outer `title_th`, `media_type`, and `category` values equal the
corresponding `content` values.

`adminGetGalleryMediaOptions` returns:

```text
data = {
  items: [{
    media_id, entity_type, entity_id, role, alt_th, alt_en, fallback,
    outputs: [{ width, height, path }]
  }],
  page, page_size, total, total_pages
}
```

Every option has `entity_type = gallery` and `role = gallery`; source paths,
hashes, byte counts, and other manifest internals are excluded.

`createGalleryItem`, `updateGalleryItem`, and `deleteGalleryItem` return:

```text
data = {
  media_id, title_th, media_type, category, status, revision,
  created_at, updated_at, media_state, audit_status
}
```

Create always returns a draft image. Delete always returns `status = deleted`.
`audit_status` is exactly `recorded` or `unconfirmed`. An uncertain entity
mutation returns no success data and exposes only:

```text
error = {
  code: "OUTCOME_UNKNOWN",
  message,
  retryable: false,
  media_id
}
```

### 18.2 Admin

ค่าเรียงลำดับเริ่มต้น:

- `updated_at desc`

---

## 19. API Acceptance Criteria

API จะถือว่าผ่านเมื่อ:

1. ทุก action ส่ง response เป็น JSON format เดียวกัน
2. `getPlaces` โหลดรายการสถานที่ได้
3. `getPlaceDetail` โหลดรายละเอียดสถานที่ได้
4. `getMapPlaces` ส่งเฉพาะสถานที่ที่มีพิกัดได้
5. `getRoutes` และ `getRouteDetail` แสดงเส้นทางหลัก 4 จุดได้ถูกลำดับ
6. `submitReview` บันทึกรีวิวเป็น `pending`
7. Public API ไม่แสดงข้อมูล `hidden`, `draft`, `deleted`
8. Public API ไม่แสดงรีวิวที่ยังไม่อนุมัติ
9. `adminLogin` ใช้งานได้
10. Protected Admin actions ปฏิเสธ request ที่ไม่มี token except `adminLogin`
11. Admin สามารถสร้าง/แก้ไข/ลบแบบ soft delete ได้
12. เมื่อแก้ข้อมูลแล้ว cache ถูกล้าง
13. Frontend ใช้ `api.js` และ `admin-api.js` เรียก API ได้
14. Error ทุกกรณีเป็น JSON ไม่ใช่ HTML

---

## 20. Codex Instructions for API

เมื่อใช้ Codex สร้างหรือแก้ API ให้ยึดกติกานี้:

1. อ่าน `docs/API_SPEC.md` และ `docs/DATA_SCHEMA.md` ก่อนแก้ API
2. ใช้ action name ตามเอกสารนี้เท่านั้น
3. ใช้ response format มาตรฐานทุกครั้ง
4. ห้ามเปลี่ยนชื่อ field ที่กำหนดใน DATA_SCHEMA
5. Public API ต้องกรองเฉพาะ `published`
6. Protected Admin actions ต้องตรวจ authoritative token except `adminLogin`
7. ใช้ Lock Service กับการเขียนข้อมูล
8. ใช้ Cache Service กับ Public API ที่อ่านบ่อย
9. ห้ามสร้าง endpoint ใหม่ซ้ำซ้อน
10. ถ้าจำเป็นต้องเพิ่ม endpoint ให้เพิ่มในเอกสารนี้ก่อน
11. หลังแก้ API ต้องทดสอบอย่างน้อย 1 public action และ 1 admin action
12. ถ้าไม่แน่ใจ ให้ถามก่อน ไม่เดา

---

## 21. M7 Admin Places authoritative API override

This section replaces the older future-CRUD Place material in sections 7.4–7.7 for M7 only. It does not make the remaining future Admin CMS examples routed APIs.

### 21.1 Router and server actions

The Router exposes only these M7 Place actions, all by POST: `adminGetPlaces`, `adminGetPlaceDetail`, `adminCreatePlace`, `adminSavePlaceDraft`, `adminPublishPlace`, `adminInspectPlaceDependencies`, `adminUnpublishPlace`, `adminArchivePlace`, `adminRestorePlace`, and `adminGetPlaceMediaOptions`. Existing POST actions `adminLogin`, `adminValidateSession`, and `adminLogout` remain available. There is no generic arbitrary-action dispatcher and the older `createPlace`, `updatePlace`, and `deletePlace` examples are not routed M7 aliases.

Every protected request carries the raw session token in the JSON body only. Requests use `POST`, `Content-Type: text/plain;charset=utf-8`, a 12-second client timeout, and exactly one fetch with no automatic retry. There is no `Authorization` header, query token, or cookie-token contract. The server validates the session and role for every action; browser role presentation is never authorization.

### 21.2 Place façade and request grammar

`TakhunAdminApi` provides explicit methods only: `getPlaces`, `getPlaceDetail`, `getPlaceMediaOptions`, `inspectPlaceDependencies`, `createPlace`, `savePlaceDraft`, `publishPlace`, `unpublishPlace`, `archivePlace`, and `restorePlace` (alongside login/session/logout). Its Place requests map one-to-one to the routed action names above.

- List: `{ keyword?, category?, status?, page?, page_size? }`; empty status defaults to non-archived and `all` includes archived.
- Detail: `{ place_id, view }`, where `view` is `working` or `published`.
- Media options: `{ place_id, role?, page?, page_size?, keyword? }`, with optional `role` `all`, `cover`, or `gallery`.
- Dependency inspection: `{ place_id }`.
- Create: `{ content }`; the server generates the immutable `place_id` and creates a draft.
- Draft save: `{ place_id, expected_version, content }`.
- Publish, Unpublish, and Restore: `{ place_id, expected_version }`.
- Archive: `{ place_id, expected_version, confirmed: true }`.

Content uses `gallery_media_ids` as `""` or an ordered ID array. Client-supplied status, ID, actor, timestamps, versions, or audit fields are not writable.

Success projections expose only safe fields. Detail/write responses include `place_id`, `status`, `entity_version`, `working_version`, `published_version`, `has_active_draft`, `created_at`, and `updated_at`; detail additionally exposes safe content/media/capabilities. List display state may be `published_with_draft` only when a published Place has an active draft; it is derived, not persisted.

### 21.3 Lifecycle, concurrency, dependencies, and cache

Place lifecycle is `draft`, `published`, `archived`: Create → draft; Save Draft preserves draft or a published Place's working draft; Publish promotes an active draft; Unpublish published → draft; Archive draft/published → archived; Restore archived → draft only. Draft saves do not mutate Public data. Server-side `expected_version` checking under the write lock returns `CONFLICT` for stale input. There is no force overwrite, automatic retry, or automatic merge.

`adminInspectPlaceDependencies` is advisory. Archive rereads the Place/version and recomputes dependencies under lock; its successful response contains fresh safe dependency groups: `routes`, `nearby_places`, `products`, `events`, `gallery`, `trip_templates`, and `reviews`. No preview token, hash, or count is authority. Route dependencies follow `route_places.place_id` → `route_places.route_id` → `routes.route_id`, never a nonexistent `routes.place_ids` field.

The `PLACE_PUBLIC_CACHE_EPOCH` affects Places, Place Detail, Map Places, Home, Search, Route Detail, Trip Templates, Product Detail, Event Detail, and Reviews; it excludes Route/Product/Event lists, Gallery, Settings, and Categories. Save Draft and media-option reads do not bump it. Publish, Unpublish, and Archive of a published Place do; Archive of a draft and Restore do not. A failed epoch-changing transaction restores the prior epoch.

### 21.4 Safe errors and return handling

Server safe codes are `VALIDATION_ERROR`, `UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`, `CONFLICT`, `RATE_LIMITED`, and `SERVER_ERROR`. `NOT_FOUND` was already part of the documented global API vocabulary; M7 extends the strict Admin browser/API allowlist to preserve it for Place outcomes. `CONFLICT` is the new M7 concurrency outcome. Neither change broadens the safe envelope. The client also uses local `NETWORK_ERROR`, `TIMEOUT`, `HTTP_ERROR`, and `MALFORMED_RESPONSE`; unknown server codes normalize to `SERVER_ERROR`. Raw backend messages, rows, stack traces, and token data are not user-facing.

The protected Place Edit return grammar accepts only `place-edit.html` or `place-edit.html?place_id=<canonical ID>`. Historical `?edit=`, empty/duplicate/extra parameters, fragments, arbitrary query preservation, traversal, credentials, and authentication material are rejected. Invalid Place Edit intent falls back to `places.html`.

### 21.5 Deployment state

The M7 actions are implemented and locally tested, but remote operations remain human-only and pending: `clasp push`, Apps Script deployment, Script Property setup/change, Sheet backup/schema setup, migration dry-run/execution/verification/rollback exercise, staging/production QA and release, branch push, PR, and merge. This document does not authorize or claim any of them complete.

## 22. Final API Direction

API ของ **Takhun Trip** ต้องเรียบง่าย ใช้งานจริง และดูแลต่อได้

แนวทางสำคัญ:

- ใช้ action-based API
- ส่ง JSON format เดียวกันทุกครั้ง
- แยก Public API กับ Admin API ชัดเจน
- ใช้ Google Sheets เป็นฐานข้อมูลหลัก
- ใช้ Cache เพื่อลดการโหลดซ้ำ
- ใช้ Lock เพื่อลดปัญหาการเขียนข้อมูลชนกัน
- ใช้ soft delete
- รองรับภาษาไทย/อังกฤษ
- รองรับข้อมูลแผนที่และพิกัด
- ไม่ทำระบบซับซ้อนเกิน MVP

## M8 PR1 Phase A — implemented Product/Event Admin contract

The [Phase A contract](M8_PHASE_A_CONTRACT.md) is authoritative for Product/Event Admin reads, writes, lifecycle, revisions, audit and failure behavior. It supersedes the historical examples in sections 7.12–7.19: create always makes a draft; updates/deletes require `expected_revision`; status assignments follow an explicit transition matrix. Existing action names are preserved, with `adminGetProductDetail` and `adminGetEventDetail` added. All ten actions use authenticated POST-body transport. All four Admin roles can read; only editor/super_admin can write.

Product/Event list/detail, Home and Search cache keys now also include the Script Cache content generation. Existing Place epoch behavior is unchanged. See the contract for exact payload fields, safe error codes, verified-write/audit-warning semantics and Phase B reconciliation requirements. Products/Events UI is not implemented in Phase A.
## Admin Settings 2026-10-13 authority

This section supersedes older `adminGetSettings` and `updateSettings` examples. Admin Settings manages exactly 12 public keys and `maintenance_mode` is excluded and not managed. Both Admin actions are strict literal POST-body actions. Every authenticated Admin role may call `adminGetSettings`; only `super_admin` may call `updateSettings`. The write payload contains exactly `expected_revision` and a complete twelve-key `settings` object.

Canonical rows must exist exactly once and contain valid values and timestamps. Revision hashes canonical values plus persisted monotonic timestamps, preventing ABA. A no-op changes no cell, timestamp, cache, or audit. Changed writes update only the changed canonical value/timestamp cells and preserve all unrelated rows, columns, formulas, formats, and metadata.

Public cache misses and fills share the script lock with mutation; invalidation is verified before the first write. A pre-existing in-flight cache-hit read may still complete with its old value, but a stale cache miss cannot refill after a successful save. Scattered Google Sheets writes are non-atomic. Any attempted write whose persistence or read-back cannot be verified returns `OUTCOME_UNKNOWN` with `retryable:false` and is never retried automatically.

Formula-backed canonical values are invalid persisted state. Historical literal apostrophes remain literal. New formula-trigger text is rejected, except a complete valid Thai `+66` phone. Apps Script values/formulas/write coercion is simulated by local tests; it is not real Google Sheets evidence.

### Site images 2026-12-22 (spec D35)

The Settings page no longer edits `logo_url` and `hero_image_url` as text; both keys stay in the 12-key contract unchanged. The home Hero photo and the logo mark are uploaded in their own section (`admin-site-images.js`, `SiteImageService.gs`) and stored as `media_uploads` rows with `entity_type` = `site` and `entity_id` = `hero` or `logo` (one active row each). Files: `uploads/site/hero/<32 hex>-(1600|800).(webp|jpg)` and `uploads/site/logo/<32 hex>-(1600|800).png` (for the logo the suffix means large = up to 512 px and small = 160 px). `super_admin` writes, every admin role reads. Public GET `getSiteImages` returns `{ hero, logo }` (photo or null); admin POST actions: `adminGetSiteImages`, `adminSetSiteImage`, `adminClearSiteImage`, `adminRetrySiteImageDeletes`. `public/js/site-images.js` shows them and falls back to the site's own pictures on any failure. Release order: media Worker, Apps Script, website.
