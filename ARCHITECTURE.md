# Architecture

South Indian Restaurant Management System: a static web app that talks directly to Firebase from the browser. There is no application server and no build step.

Product requirements and full Firestore schemas are in [PRD.md](PRD.md).

## 1. System overview

```mermaid
flowchart LR
  subgraph People
    C([Customer phone])
    S([Staff phone / tablet])
    O([Owner])
    P([Receipt printer])
  end

  subgraph Pages["GitHub Pages (static files)"]
    I[index.html<br/>marketing]
    U[users.html<br/>QR menu and cart]
    A[admin.html<br/>portal]
  end

  subgraph Firebase["Firebase project (one per restaurant)"]
    AU[Authentication]
    DB[(Cloud Firestore)]
    ST[(Cloud Storage)]
  end

  C --> U
  S --> A
  O --> A
  U -- "read config/menu" --> DB
  A -- "sign in" --> AU
  A -- "menu, tables, bills" --> DB
  A -- "dish photos" --> ST
  C -. "order QR on screen" .-> S
  A -- "browser print" --> P
```

## 2. Pages and modules

| Page | Script entry | Purpose |
|---|---|---|
| `index.html` | `js/landing.js` | Marketing page. Never touches Firebase. Forwards `?t=` and `?table=` links to `users.html`. |
| `users.html` | `js/menu-app.js` | Public menu, filters, cart, order QR. |
| `admin.html` | `js/admin-auth.js` | Sign-in and routing for billing, menu, staff code and settings. |

```mermaid
flowchart TD
  menu[menu-app.js] --> common[common.js]
  menu --> qr[qrcode.js]
  menu --> cfg[firebase-config.js]

  auth[admin-auth.js] --> backend[backend.js]
  auth --> billing[admin-billing.js]
  auth --> mm[admin-menu.js]
  auth --> set[admin-settings.js]
  billing --> hist[admin-billing-history.js]
  billing --> receipt[receipt.js]
  billing --> jsqr[jsqr.js]
  billing --> portal[portal-common.js]

  backend -->|live config| fb[backend-firebase.js]
  backend -->|placeholder config| demo[backend-demo.js<br/>localStorage]
```

`backend.js` picks one of two implementations with the same interface. If the API key in `firebase-config.js` starts with `REPLACE_`, the app runs in **demo mode** and keeps everything in the browser.

## 3. Order flow

The customer never writes to the database. The order travels from the customer's screen to the staff camera inside a QR code.

```mermaid
sequenceDiagram
  autonumber
  actor C as Customer
  participant U as users.html
  actor S as Staff
  participant A as admin.html
  participant DB as Firestore
  participant P as Printer

  C->>U: Scan table QR (users.html?t=4)
  U->>DB: Read config/menu (1 read)
  C->>U: Add dishes, tap Ready to Order
  U-->>C: QR: admin.html#o=4:item_004*2,item_009*1
  S->>A: Scan the QR
  A->>A: Look up names and prices in the live menu
  S->>A: Send order and print KOT
  A->>DB: Append round to tables/Table 04 (transaction)
  A->>P: Kitchen ticket
  S->>A: Bill paid
  A->>DB: Create orders/date-number and free the table (one transaction)
  A->>P: GST bill
```

The QR carries only dish IDs and quantities. For dishes on the menu, names and prices come from the staff device's copy, not from the QR.

## 4. Table lifecycle

```mermaid
stateDiagram-v2
  [*] --> Empty
  Empty --> Occupied: first round sent
  Occupied --> Occupied: add round
  Occupied --> BillRequested: staff requests bill
  BillRequested --> Occupied: add round
  Occupied --> Empty: bill paid
  BillRequested --> Empty: bill paid
```

Parcel and counter orders skip the table and are saved straight to `orders`.

## 5. Data

```mermaid
erDiagram
  CONFIG_MENU ||--o{ MENU_ITEM : contains
  TABLES ||--o{ LINE : "has rounds of"
  ORDERS ||--|{ LINE : bills
  MENU_ITEM ||--o{ LINE : "copied into"
  STAFF_ACCESS ||--o{ STAFF_SESSION : validates
```

| Path | Contents |
|---|---|
| `config/menu` | Restaurant details, GST, parcel settings, categories and every dish, in one document. |
| `tables/{table}` | Open order: status, session ID, rounds, items. |
| `orders/{yyyy-mm-dd-n}` | Paid bill. The ID makes a day's bill numbers unique. |
| `private/staffAccess` | Today's 6-digit code and its expiry. |
| `staff_sessions/{uid}` | The code each staff device signed in with. |
| Storage `menu/*` | Custom dish photos. |

## 6. Security

Enforced by [firestore.rules](firestore.rules) and [storage.rules](storage.rules), not by the page code.

| Data | Public | Staff | Owner |
|---|---|---|---|
| Menu | read | read | read, write |
| Tables | read | create, add rounds, request bill, settle | everything |
| Bills | none | read, create | everything |
| Staff code | none | none | read, write |
| Dish photos | read | read | upload |

- **Owner:** Google sign-in with the verified email named in the rules.
- **Staff:** anonymous sign-in plus today's code. Rotating the code or passing midnight ends the session.
- **Known limitation:** `tables/{table}` is publicly readable, so anyone who knows the project ID can read open table orders. Bills are not public.
- **Known limitation:** the QR importer also accepts a hand-made payload with an unknown dish ID and its own price. Staff should check the items before sending.

## 7. Performance and cost

- The public page uses Firestore Lite and makes one read per visit.
- The menu is cached in `localStorage`, so repeat visits render at once and then refresh.
- Photos are small WebP files, and custom uploads are resized in the browser before upload.
- Typical usage fits Firebase and GitHub Pages free tiers. Cloud Storage requires a billing account, so set a budget alert.

## 8. Deployment

Each restaurant gets its own repository and Firebase project.

```mermaid
flowchart LR
  T[Template repository] --> R[Restaurant repository]
  R --> GP[GitHub Pages]
  F[New Firebase project] --> K[Paste config and owner email]
  K --> R
  K --> RU[Publish security rules]
  GP --> M[Import menu in admin.html]
  M --> Q[Print table QRs for users.html?t=N]
```
