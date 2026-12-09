# Project Flow
Software Engineering in Construction Information Systems

## Student Information
| Name | Student ID |
|------|-------------|
| Ryan Lourentino A. | M11505803 |
| 羅奕展 | M11505505 |


## Run the app

Requires Docker Desktop.

```bash
git clone https://github.com/ryanlourentino/project-flow.git
cd project-flow
cp .env.example .env        # Windows PowerShell: copy .env.example .env
docker compose up --build
```

Open http://localhost:3000 and log in with one of the demo accounts below. The first start builds the database:
`db/init/01_etl.sql` loads the TSV files from `db/data`, then the numbered files `02` onward add the web app's tables
and demo data, in order (this takes a little while). Reset the database with `docker compose down -v`.
Uploaded project documents are stored in the `uploads/` folder (not in the database, not in git); after a database
reset you can delete the files in `uploads/documents/` and `uploads/bim/` (BIM models) as well.

**Receipt OCR.** The Docker image installs Tesseract (`tesseract-ocr`, English). When a photo (JPG, PNG, WEBP) is
uploaded with "Read the text on the picture" ticked, the server reads it, saves the text, finds the date, the total and
an order number of the same project (and links the document to that order), and makes the text searchable. PDFs are not
read: use "Add text" to type their text by hand. Text can be corrected on the "Text" button. Set `OCR_LANGS` in `.env`
for more languages (the language pack must be installed in the image). After pulling this change run
`docker compose down -v` and `docker compose up -d --build` (new database column, new image).
MySQL is also reachable from a database tool at `127.0.0.1:3307` (user and password from `.env`).

## Project structure

```
app.js            Express entry point (middleware and routers)
config.js         Settings read from .env
db.js             Shared MySQL connection pool
routes/           One router per feature
middleware/       Shared checks (login, roles)
views/            Handlebars layouts, partials and pages
public/           CSS, JS, uploaded photos
db/               TSV source data and numbered SQL init files
docs/             ERDs, changelog, team workflow (CONTRIBUTING.md)
```
## Features (Assignments #4 and #5)

Every page that changes data uses HTMX: the server sends back only the changed part of the page, so nothing reloads.

| Feature | Who | Page | Create | Read | Update | Delete |
|---|---|---|---|---|---|---|
| Homepage | Visitors (not logged in) | `/` | - | What Project Flow is, live numbers (products on sale, offers, verified suppliers, rental partners), who it is for, how it works, what you can buy (categories), about, contact with map link. Logged-in users go to their dashboard | - | - |
| Sign up | Visitors | `/register` | New account: choose Contractor (with a role: procurement / project manager / logistic / site engineer), Material supplier (optional ISO certificate number) or Equipment rental partner; company, email, phone, address, username (checked while typing), password. Logged in at once, with a welcome notification. A new Supplier waits for the Admin's review (Manage > Suppliers > Waiting for review) before getting the Verified badge | - | - | - |
| Dashboard | Everyone | `/dashboard` | - | Account details, 4 clickable tiles per account type (Contractor: open orders with what to do - confirm received, rate - cart, active projects, total bought; Supplier / Rental partner: new orders to answer, rating, on sale, verification or new products; Admin: suppliers and products to review, listings, commission earned). A tile turns black-edged when something waits for the user. Latest 5 orders (whole row opens the order), earlier purchases from the source data (Contractor), notifications | Mark notifications as read | - |
| My account | Everyone | `/account` | - | Username and account type (fixed), company details; a Supplier sees its certificate status; a Contractor sees its plan (Starter or Professional) | Company name, email, phone, address; a Contractor's role; a Supplier's ISO certificate number until the Admin has decided; password (current password first, at least 8 characters, new one typed twice; a notification confirms it) | - |
| Forgot password | Visitors, Admin | `/forgot-password`, Manage > Users (`/admin/users`) | A user who cannot log in sends username + account email from the login page's "Forgot password?" link (same answer for every input, one open request per user, 10 per hour per address; no email is sent) | Admin: all accounts to look at (company, username, type, email, phone, address, role / verification), search, filters (All, Asked for help, per account type), the people who asked on top, a count on the tab | Admin: Reset password creates a random temporary password, shown once, valid 24 hours; the user must choose their own at the next login (nothing else opens before that); Dismiss closes a request. Admin accounts cannot be reset here | - |
| Categories | Admin manages, everyone browses | `/categories`, `/categories/manage` | Add category | Cards with search, products per category | Rename, description | Only when the category has no products |
| Sellers | Everyone logged in | `/sellers`, `/sellers/:id` | - | Directory of all Suppliers and Rental partners (rejected suppliers are left out): filter buttons with counts (All / Suppliers / Rental partners / Verified), search for company, city or product, sort (Best rated / Most products / Name A-Z), 10 per page, whole row opens the seller page with profile, rating and all products | - | - |
| Favorite sellers | Contractor | `/favorites`, seller page `/sellers/:id` | "Save to favorites" on a seller's page, with an optional private note | List of saved sellers (newest first) with type, Verified badge, location, rating, products on sale, note and date; search for company, city or note. A "My favorite sellers" button on the Sellers page; the seller page shows "In your favorites" | The note (in the list with Edit note, or on the seller page) | Remove (in the list or on the seller page), with confirm |
| Listings (My Products) | Supplier, Rental | `/listings` | Pick category and product (or add a new product, marked "New" until the Admin reviews it), set price, stock (for a Rental partner: the number of machines owned, the fleet), minimum order, lead time | Own listings with search and pages | Price, stock, terms, description | With confirm |
| Cart | Contractor | `/cart` | "Add to cart" on a product's offers page | Grouped by seller, with totals | Quantity (checked against stock and minimum order) | One line or all |
| Projects | Contractor | `/projects` | Name, site address, phase; documents (PDF or photo, linked to an order); receipt photos are read by OCR (Tesseract, on our own server, no internet) | In construction order; project page with its orders, money spent and documents | Name, address, phase | Not while documents, BIM models or orders belong to it; documents can be edited (kind, title, order, replace the file) or deleted |
| Site team | Contractor | project page `/projects/:id` | Add a person to a project: name, job (project manager, site engineer, foreman, safety officer, procurement, other), phone and email (optional; checked on the server) | The project's team, project manager first; phone and email open the phone or mail app | Name, job, phone, email (Edit in the row) | Remove, with confirm; deleting a project also deletes its team list |
| Site engineer login | Contractor invites, Site engineer | Site team on `/projects/:id`, `/register/site-engineer`, Dashboard, `/site/projects/:id` | Contractor: **Invite** next to a person gives a one-time code (8 characters, 7 days; only its hash is saved). The site engineer signs up with it (the page shows who the code is for while typing), or types a new code on their dashboard to join another project of the same company. Site engineers upload receipts and site photos (OCR when the company is on Professional) | Site engineer: Dashboard with their projects, orders on the way and next delivery date; project page with the team, the orders without prices, and all documents. Contractor: Login column (Can log in / Invited) and "by <name>" next to uploads | Contractor: New code (the old one stops working) | Contractor: Remove access or Cancel invite; Site engineer: delete only their own uploads. A site engineer cannot order, see the cart or prices, or rename the company |
| BIM models | Contractor (site engineers see and download) | project page `/projects/:id` (BIM models) | Upload an IFC, Revit (.rvt) or Navisworks (.nwd, .nwc) file, at most 100 MB, with a title and discipline (Architecture / Structure / MEP / Other); the file's content is checked against its name. An IFC model is read at once on the Professional plan | List with file, format, size, uploader; for a read IFC model a table per element kind (footings, slabs, columns, beams, walls, doors, windows ...): count, volume (m³), area (m²), length (m), from the base quantities in the file (millimetre and imperial models are converted); download (always as a file) | Title, discipline, replace the file; Read quantities / Read again (Professional, IFC only) | Delete the model with its file and quantities, with confirm |
| Orders | Contractor | `/orders` | Checkout: the cart becomes one order per seller, for a project; rentals with start and end date. Double-booking check: a machine can't be rented on days when the whole fleet is already booked (live message on the product page, red line in the cart, refused at checkout and for extensions; the message says when the same period is free) | My orders (newest first, 10 per page) with filter buttons and counts (All / Waiting for seller / In progress / Finished / Declined or cancelled) and a search for order number, seller, project or product; one order with its lines | Cancel while Pending (materials stock back; a cancelled rental frees its days), Confirm received (materials), ask a rental extension, rate the seller (1-5 stars + comment, can be changed) | - |
| Reminders | Contractor | product page, `/cart`, checkout | (demo rules in `22_reminder_rules.sql`) | "Don't forget": products usually needed with the ones you buy (rebar -> tie wire, concrete -> formwork, ground rod -> grounding wire, helmet -> vest...), with the lowest price and number of offers | - | - |
| Orders (seller) | Supplier, Rental | `/sales` | - | Incoming orders: New / In progress / Done / All with counts, search for order number, buyer, project, address or product, 10 per page, number of new orders on the tab | Accept or decline each line with a reason (partial accept, stock back, new total), planned delivery date, message; then Dispatched (materials) or On site (rentals); accept / decline rental extensions; Returned (the booked days are free again); accepting an extension is refused if another order booked those days meanwhile | - |
| Stock & prices | Supplier, Rental | `/stock` | Price and stock (Rental: machines) typed straight into one table of all own listings; rows with unsaved changes are marked and counted; one Save for everything (all or nothing, wrong rows marked in red). Download the listings as CSV, edit in Excel, load it back (empty cell = keep, comma or semicolon files, one wrong line = nothing saved) | Search in the table | Price, stock | - |
| Stock API | Supplier, Rental | `/api-access`, `/api/v1/listings` | Create, replace or revoke a personal API key (shown once; only a hash is saved) | Key start, creation and last use, curl examples | The seller's own system reads listings (`GET /api/v1/listings`) and changes stock and price of one (`PATCH /api/v1/listings/:id`) or up to 200 listings at once (`PATCH /api/v1/listings`, all or nothing). Same rules as My Products; a rejected Supplier can read but not change; JSON answers | Revoke key |
| Admin: Suppliers | Admin | `/admin/suppliers` | - | Filter (waiting for review, approved, not reviewed, rejected), search, pages | Approve a legit company (certificate optional), Reject with a reason (hides the supplier's products from buyers), Undo | - |
| Admin: All listings | Admin | `/admin/listings` | - | Every listing, newest first, search, pages; odd prices marked | - | Remove a listing that breaks the rules (the seller is notified) |
| Admin: New products | Admin | `/admin/products` | (sellers add them in My Products) | Products waiting for review | Approve, edit name / unit / category, merge a duplicate into an existing product | Remove the product and its listings |
| Admin: Orders & commission | Admin | `/admin/orders`, `/admin/orders/:id` | - | Tiles: commission earned (finished orders: 2% materials, 10% rentals), still to come (orders in progress), order value, orders waiting for sellers; every order with filter (waiting, in progress, finished, declined / cancelled), search by order number / buyer / seller / project, pages; read-only order page with both contacts and the commission. Also a Commission tile on the Admin dashboard | - | - |

Buyers compare offers on `/categories/<id>` (lowest price per product) and `/items/<id>` (every seller; sort by Cheapest, Fastest or Best rated, and filter Verified only for materials; sold-out offers are always last).
Unknown pages show a friendly 404 page and server errors a friendly error page. Log in is closed for 10 minutes after 5 wrong passwords for the same username from the same address.
Every change is checked on the server: required fields, number ranges, and that users only change their own data.

## Demo accounts

A step-by-step demo story with all accounts is in [docs/DEMO.md](docs/DEMO.md).

You can also create your own account at `/register` (Sign up). Every company in the ETL data has an account. Passwords are placeholders for testing only:
the ETL sets each password to `changeme-<company id>`, stored as a SHA-256 hash.

| Account type | What it can do | Username | Password |
|---|---|---|---|
| Admin | Manage: categories, supplier verification, all listings, review of new products, users (help with forgotten passwords), orders & commission | `admin` | `admin1234` |
| Supplier | My Products: list materials with own price and stock; browse and compare offers | `superior_foundations_99_28001683` | `changeme-28001683` |
| Rental | My Products: list rentable equipment; browse and compare offers | `atlas_foundations_51794209` | `changeme-51794209` |
| Contractor | Compare offers, Favorite sellers, Cart, Projects | `central_hardware_03028108` | `changeme-03028108` |
| Site engineer | Contractor A's site engineer (Kevin Chen): his projects, orders on the way, upload receipts and photos | `kevin_chen_site` | `kevin1234` |

To find another account of a type:

    docker compose exec db mysql -uroot -prootpassword projectflow -e "SELECT username, source_company_id FROM Users WHERE account_type='Supplier' LIMIT 5;"

Its password is `changeme-` followed by its `source_company_id`.

## Plans (the SaaS model of the proposal)

Besides the 2% commission on materials and 10% on rentals, Contractors choose a plan (My account > Plan). There is no real
payment in this version: the button switches the plan at once, to show both plans. In the demo data every second
Contractor is on Professional; Contractor A (`central_hardware_03028108`) is **Professional** and Contractor B
(`premier_construction_19549147`) is **Starter**.

| | Starter ($0 / month) | Professional ($50 / month) |
|---|---|---|
| Compare sellers, order, rentals, delivery dates, star ratings | yes | yes |
| Receipt OCR scanner (project documents) | typed text only | yes |
| Reminders for products usually forgotten (product page, cart, checkout) | hint to upgrade | yes |
| Supplier scorecard (who rated, with comments) | stars only | yes |
| BIM models: quantities read from IFC files | upload and download only | yes |

Sellers and the Admin always see everything that belongs to their role. A site engineer gets the tools of the plan of the company they work for.

## Not in this version

The site map below is the full plan. Built in this version: homepage, sign up and login for all roles (site engineers with an invitation code), dashboards,
suppliers' and rental partners' products and stock (page, CSV and API), cart, orders with rental double-booking check,
reminders, ratings, project documents with receipt OCR, Admin review and commission. Still future work (marked low
priority or not built):

- Blog, team pages and a contact form (the contact form is only part of the homepage: it has the contact details and a map link, no message form)
- Offline phone queue and sync, mobile app scanner (OCR works on photos uploaded on the website)
- Express delivery with drivers and truck tracking
- AI reminders, AI predictive procurement (the BIM quantities are read, but not yet turned into orders), 3D view of BIM models, low-resource alerts
- Real payments for the plans (the switch on My account is a demonstration) and safer password hashing (demo passwords use SHA-256)

## Priority Legend

| Priority | Color | Description |
|---|---|---|
|  High | Red | Core functions that should be implemented first |
|  Medium | Yellow | Important functions implemented after the core functions |
|  Low | Green | Lower-priority and future enhancement functions |

```mermaid 
graph LR
	%% Priority Class Definitions
	classDef high fill:#ff4d4f,stroke:#a8071a,stroke-width:2px,color:#ffffff;
	classDef medium fill:#faad14,stroke:#ad6800,stroke-width:2px,color:#ffffff;
	classDef low fill:#52c41a,stroke:#237804,stroke-width:2px,color:#ffffff;

	%% Public Project Flow Website
    subgraph Public["Public Project Flow Website"]
        A[Homepage] --> B["About Us"]
        A --> C["Blog"]

        C --> C1["Our Team"]
        C --> C2["Our History"]

        C1 --> CA1["Profile: Ryan Lourentino"]
        C1 --> CA2["Profile: 羅奕展"]

        A --> D["Contact Us"]
        A --> E["Services"]
    end

    %% Customer Contact Services
    subgraph Contact["Project Flow Contact Services"]
        D --> D1["Contact Info"]
        D1 --> D2["Map & Directions"]
        D1 --> D3["Contact Form"]
    end

    %% Project Flow Application Section
    subgraph App["Project Flow Application"]
        E --> Co1["For Contractors"]
        E --> Sup1["For Suppliers"]
        E --> ER1["For Equipment Rental"]
		E --> Ad1["For Platform Admins"]

		%% Notification Services
		subgraph Notification["Notification Services"]
			E --> N["Notification Management"]
			N --> N1["Order Notification"]
			N --> N2["Order Processing"]
			N2 --> N3["AI Predictive Order Processing"]
			Pro9 --> N1
		end

        %% Contractor Homepage
        subgraph Contractors["Contractor Dashboard"]
            Co1 --> Pro1["Procurement Team"]
            Co1 --> SE1["Site Engineer"]

            Pro1 --> Pro2["Registration"]
            Pro1 --> Pro3["Login"]
            Pro2 --> Pro3
			SE6 --> SE7["Documentation Storage"]
			SE7 --> SE8["Documentation List"]

            %% Procurement Dashboard
            subgraph Procurement["Procurement Dashboard"]
                Pro3 --> Pro4["Dashboard"]
                Pro4 --> Pro5["Supplier List & Ratings"]
                Pro4 --> Pro6["Rental Partner List"]
                N2 --> Pro7["Auxiliary Reminders"]
				Pro4 --> Pro7
				Pro4 --> SE8
				N1 --> Pro4
				Pro5 --> Pro9["Check Out Order"]
				Pro6 --> Pro9
				N3 --> Pro10["AI Auxiliary Reminders"]
				Pro7 --> Pro10
				Pro4 --> Pro11["BIM Upload"]
				Pro11 --> Pro12["AI-Based Predictive Procurement"]
            end

            SE1 --> SE2["Registration"]
            SE1 --> SE3["Login"]
            SE2 --> SE3

            %% Site Engineer Dashboard
            subgraph SiteEngineer["Site Engineer Dashboard"]
                SE3 --> SE4["Dashboard"]
                SE4 --> SE5["Mobile OCR Scanner"]
                SE4 --> SE6["Project Documentation"]
				SE4 --> SE8
            end
        end

        %% Supplier Homepage
        subgraph Suppliers["Supplier Dashboard"]
            Sup1 --> Sup2["Registration"]
            Sup1 --> Sup3["Login"]
            Sup2 --> Sup3
            Sup3 --> Sup4["Dashboard"]
            Sup4 --> Sup5["Inventory Overview"]
            Sup4 --> Sup6["Customer Management"]
			N1 --> Sup4
			Sup6 --> Sup7["Order Processed"]
			Sup7 --> N2
        end

        %% Rental Homepage
        subgraph Rentals["Rental Dashboard"]
            ER1 --> ER2["Registration"]
            ER1 --> ER3["Login"]
            ER2 --> ER3
            ER3 --> ER4["Dashboard"]
            ER4 --> ER5["Equipment Overview"]
            ER4 --> ER6["Customer Management"]
			N1 --> ER4
			ER6 --> ER7["Order Processed"]
			ER7 --> N2
        end

		%% Delivery Services
		subgraph Delivery["Express Delivery Services"]
			Pro9 --> ED["Order Processing"]
			ED --> ED1["Assigning Driver & Delivery Truck"]
			ED1 --> ED2["Truck Location Tracker"]
			ED2 --> Pro4
			ED2 --> SE4
			ED2 --> Sup4
			ED2 --> ER4
		end

		%% Admin Portal
        subgraph Admin["Platform Administration"]
            Ad1 --> Ad2["Login"] --> Ad3["Admin Console"]
            Ad3 --> Ad4["Supplier Verification Gate"]
            Ad3 --> Ad5["Marketplace Quality Control"]
        end
    end

	%% Direct Navigation Links back to Contact
	Sup1 -.-> D1
	ER1 -.-> D1

	%% Priority Class Assignments
	class A,Ad1,Ad2,Ad3,Ad4,Co1,D,D1,E,ER1,ER2,ER3,ER4,ER5,N,PM1,PM2,PM3,PM5,Pro1,Pro2,Pro3,Pro4,SE1,SE2,SE3,SE4,SE6,Sup1,Sup2,Sup3,Sup4 high;
	class Ad5,B,D2,D3,ER6,ER7,N1,N2,PM4,Pro5,Pro6,Pro7,Pro8,Pro9,SE5,SE7,SE8,Sup5,Sup6,Sup7 medium;
	class C,C1,C2,CA1,CA2,ED,ED1,ED2,N3,Pro10,Pro11,Pro12 low;
```
