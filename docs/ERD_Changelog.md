# ERD Update (v3) — Web app tables (Assignment #4)

**Why:** The web app turns the catalog into a marketplace. Several sellers can now offer the same catalog item at their own
price, and Contractors collect offers in a cart before ordering. This needed two new tables and two new columns. Each
change is a numbered SQL file in `db/init/`, so a fresh database gets the same schema.

**Entity count:** MVP 13 (was 11), Full Version 18 (was 16).

| # | Table | Change | Reason | File |
|---|---|---|---|---|
| 1 | Categories | Added `description` (VARCHAR(255), optional) | Shown on the category cards; the Admin edits it. The 10 ETL categories get a short description. | `03_categories_description.sql`, `08_category_descriptions.sql` |
| 2 | Listings (new) | `listing_id` PK, `item_id` FK → Items, `seller_id` FK → Users, `price`, `stock`, `min_order`, `lead_days`, `description`, `created_at`; UNIQUE (`item_id`, `seller_id`) | One seller's offer for one catalog item. This is the many-to-many table between sellers and items that v2 listed under "Future improvement". `price` is DECIMAL(12,2) like `avg_price`; CHECK constraints keep price, stock and lead time ≥ 0 and the minimum order ≥ 1. | `04`, `05`, `06_listings_*.sql` |
| 3 | Users | Added `description` (VARCHAR(255)), filled by the ETL from companies.tsv | The company's own business description, shown to buyers as the seller's "About" text. Before v3 it was only used to derive `account_type`. | `01_etl.sql` |
| 4 | CartItems (new) | `cart_item_id` PK, `buyer_id` FK → Users, `listing_id` FK → Listings (ON DELETE CASCADE), `quantity` (≥ 1), `added_at`; UNIQUE (`buyer_id`, `listing_id`) | A Contractor's cart before ordering. When a seller deletes a listing, it simply disappears from carts. | `09_cart_items.sql` |
| 5 | Items | Added `is_reviewed` (BOOLEAN, default TRUE); `source_material_id` and `avg_price` may now be NULL | A seller can add a product that is not in the catalog yet. It gets `is_reviewed` = FALSE (shown as "New") until the Admin has checked it, has no source material ID and no market average yet. | `12_seller_products.sql` |
| 6 | MarketListings (view, not a table) | `SELECT` of the Listings whose seller is not a Rejected Supplier | When the Admin rejects a Supplier, their products disappear from every buyer page without being deleted; undoing the rejection brings them back. Buyer pages read `MarketListings`, seller and Admin pages read `Listings`. | `13_admin_review.sql` |
| 7 | Suppliers | Added `review_note` (VARCHAR(255), optional); Full Version ERD now also shows `verification_status` | The Admin approves a Supplier when the company is legit (an ISO certificate helps but is not required) and must give a reason when rejecting one. The Supplier sees the reason in My Products. | `14_supplier_review_note.sql` |
| 8 | PurchaseOrders, OrderItems | PurchaseOrders: `seller_id`, `delivery_address`, `ordered_at`, `note`, `planned_date`; more `order_status` values; `source_transaction_id` may be NULL. OrderItems: `listing_id`, `line_status`, `decline_reason`, `rent_start`, `rent_end` | Ordering in the app (Assignment #5): the cart becomes one order per seller, sellers accept or decline each line (partial accept), rentals have a start and end date. The historical orders from the ETL keep their values (no seller, status Delivered). | `15_orders.sql` |
| 9 | CartItems | Added `rent_start`, `rent_end` (DATE, NULL for materials) | The Contractor chooses the rental period on the product page, so the cart already shows the real price; checkout copies the dates into OrderItems. | `16_cart_rental_dates.sql` |
| 10 | PurchaseOrders | Added `answered_at` (DATETIME) and `seller_note` (VARCHAR(500)) | The seller answers an order line by line (partial accept): when they answered and their message to the Contractor (e.g. delivery time). | `17_order_answers.sql` |
| 11 | RentalExtensions (new) | `extension_id`, line (`order_id`, `item_id` -> OrderItems), `old_end`, `new_end`, `extra_value`, `status` Pending/Accepted/Declined, `decline_reason`, `requested_at`, `answered_at` | A Contractor asks to keep a rented machine longer; the Rental partner accepts (end date moves, extra days added to the order total) or declines with a reason. A separate table keeps every request, also declined ones. | `18_rental_extensions.sql` |
| 12 | Ratings (new) | `rating_id`, `order_id` (UNIQUE -> PurchaseOrders), `seller_id` (-> Users), `contractor_id` (-> Contractors), `stars` 1-5 (CHECK), `comment`, `created_at`, `updated_at` | The proposal's Supplier Scoring Engine: after an order is Delivered or Returned the Contractor rates the seller; the average is shown on the seller page and next to every offer. `seller_id` is copied from the order so averages need no JOIN. | `19_ratings.sql` |
| 13 | ProjectDocumentation | `doc_type` becomes ENUM (Delivery receipt, Bill / invoice, QA checklist, Site photo, Other); added `title`, `file_name`, `mime_type`, `file_size`, `order_id` (optional, -> PurchaseOrders, SET NULL), `uploaded_at`; `doc_url` is now the stored file's path | The Contractor uploads a project's paperwork (PDF or photo, max 10 MB) and can link it to an order (its delivery receipt). Files are kept outside `public/` and sent only to the project's owner. OCR and offline sync stay future work. | `21_project_documents.sql` |
| 14 | ReminderRules (new) | `rule_id`, `trigger_pattern` + optional `trigger_category_id`, `suggest_pattern` + optional `suggest_category_id` (-> Categories), `reason`, `is_active`; 26 demo rules | The proposal's auxiliary material reminders ("rebar -> tie wire"): shown on the product page, in the cart and at checkout. A rule disappears once a fitting product is in the cart. The full version would let an AI write such rules. | `22_reminder_rules.sql` |
| 15 | FavoriteSellers (new) | `favorite_id` PK, `contractor_id` (-> Contractors), `seller_id` (-> Users), `note` (VARCHAR(255), optional), `added_at`; UNIQUE (`contractor_id`, `seller_id`); both foreign keys ON DELETE CASCADE | A Contractor keeps the Suppliers and Rental partners they like in one list with a private note ("ask for the site discount"). Saved on the seller's page, managed on `/favorites`. Only the Contractor sees it. Demo: Contractor A has saved the two demo sellers. | `27_favorite_sellers.sql` |
| 16 | ProjectMembers (new) | `member_id` PK, `proj_id` (-> Projects, ON DELETE CASCADE), `member_name`, `member_role` ENUM (Project manager, Site engineer, Foreman, Safety officer, Procurement, Other), `phone`, `email` (both optional), `added_at` | The site team of a project: the Contractor keeps the names and phone numbers of the people on site on the project page. They are contact entries, not logins (a separate Site Engineer login stays future work). Deleting a project removes its team list. Demo: teams for two of Contractor A's projects. | `28_project_members.sql` |
| 17 | Users, SiteEngineers (new), ProjectMembers, ProjectDocumentation | Users: `account_type` also `SiteEngineer`. SiteEngineers: `site_engineer_id` PK, `user_id` (UNIQUE -> Users), `contractor_id` (-> Contractors, the company they work for), `full_name`, `created_at`. ProjectMembers: `user_id` (-> Users, SET NULL), `invite_hash` (UNIQUE), `invite_expires`; UNIQUE (`proj_id`, `user_id`). ProjectDocumentation: `uploaded_by` (-> Users, SET NULL) | Site engineers get their own login (site map: Site Engineer registration, login and dashboard). The Contractor clicks Invite next to a person in the Site team and gets a one-time code (8 characters, valid 7 days; only its SHA-256 is stored). With it the person signs up at `/register/site-engineer`, or joins another project of the same company from their dashboard. A site engineer sees only the projects they are on: the team, the orders without prices, and the documents; they upload receipts and site photos (OCR when the company is on Professional) and can delete only their own uploads. The Contractor sees who uploaded what and can take the access back. Demo: Kevin Chen (`kevin_chen_site`) on two projects of Contractor A. | `29_site_engineers.sql` |
| 18 | BimModels (new), BimQuantities (new) | BimModels: `model_id` PK, `proj_id` (-> Projects), `title`, `discipline` ENUM (Architecture, Structure, MEP, Other), `file_url`, `file_name`, `file_size`, `file_format` ENUM (IFC, RVT, NWD, NWC), `uploaded_by` (-> Users, SET NULL), `uploaded_at`, and what the reader found: `ifc_schema`, `ifc_project_name`, `storey_count`, `read_at`, `read_error`. BimQuantities: (`model_id`, `element_group`) PK, `element_count`, `volume_m3`, `area_m2`, `length_m`; ON DELETE CASCADE | Site map "BIM Upload" (the step before AI-based predictive procurement). A Contractor uploads the project's building model (max 100 MB). IFC, the open BIM standard, is read on the server (`lib/ifc.js`): the number of walls, slabs, columns, beams ... and the sum of their base quantities, converted to metres. Revit and Navisworks files are stored only (closed formats). Uploading is for everyone, reading is a Professional tool. Quantities are a separate table so a later step can compare them with orders. A project with BIM models can't be deleted (like documents). Sample model: `docs/samples/riverside-block-a.ifc`. | `30_bim_models.sql` |

**Notifications** (already in the MVP ERD) is now used: the app writes a message to a seller when the Admin approves or
rejects them, removes one of their listings, or approves, renames, merges or removes a product they added.

**Items.listed_by** no longer says who *sells* an item (that is in `Listings`, several sellers per item). It now records
the seller who *added* a product in the app; it is NULL for the products that came from the source data.

**Item names** (ETL step 2.6): a part in brackets is attached to the part before it ("Fine aggregate (Coarse sand, for
mixing)" instead of "Fine aggregate - (Coarse sand, for mixing)"), names that are only a bracket lose the brackets, and
material 67827638, whose source name is only "(Used as a crusher)", is renamed "Crawler type (used as a crusher)" like the
similar rows 205, 206 and 251.

**Demo data** (the source data has no sellers' offers or certificates): an Admin account (`02_admin_user.sql`), about 1,100
demo offers from 21 Suppliers and all 27 Rental partners with made-up sample descriptions (`07_demo_listings.sql`),
3 demo projects for the demo Contractor (`10_demo_projects.sql`), made-up ISO certificates marked "(demo)" for about
70% of Suppliers, who are then 'Approved' (`11_demo_certifications.sql`), and for the Admin pages 6 more certificates
"waiting for review" plus 3 seller-added "New" products with their listings (`13_admin_review.sql`), and 2 to 6 finished
orders with a rating for every seller with products (`20_demo_ratings.sql`, orders marked `source_transaction_id` D0000001...).

---

# ERD Update (v2) — Changelog

**Why:** The professor's TSV files (materials, companies, transactions) don't fit the original ERD in a few places, and we don't need every column or every item provided. We kept only the data Project Flow uses: **materials sold by suppliers** and **equipment rented by equipment rental companies** (machines and rentable site equipment such as temporary lighting, movable barriers and temporary toilets), stored in one catalog that users can search by category. Construction work done by subcontractors (installation, excavation, scaffolding erection) is out of scope. The changes apply to both the MVP and Full Version diagrams.

**Entity count:** MVP 11 (was 11), Full Version 16 (was 16). MaterialList and EquipmentList are merged into Items, Categories is new, and OrderMaterials and OrderEquipment are merged into OrderItems.

## Table changes

| # | Table | Change | Reason |
|---|---|---|---|
| 1 | Users | Added `source_company_id`, `company_name`, `phone`, `address` | companies.tsv provides these, and a marketplace needs contact details. Source IDs keep their leading zeros (e.g. `03028108`). `email` is not unique, because 127 emails are shared by different companies. |
| 2 | Categories (new) | `category_id` PK, `category_name` | Users search the catalog by category. A separate table keeps category names in one place (3NF). |
| 3 | Items (replaces MaterialList + EquipmentList) | `item_id` PK, `source_material_id`, `category_id` FK, `listed_by` FK → Users (nullable), `item_name`, `unit`, `avg_price`, `is_rentable` | Materials and equipment come from the same source file with the same columns. One catalog avoids two near-identical tables. `is_rentable` marks items offered for rent rather than for sale; rental is not limited to machines, so it belongs to each item, not to its category. `listed_by` is empty in the source data, so it is nullable. |
| 4 | OrderItems (replaces OrderMaterials + OrderEquipment) | `order_id` + `item_id` (composite PK, FKs), `quantity`, `unit_price`, `discount_rate` | One line table for both purchases and rentals. `quantity` is read in the item's unit: 50 kg of wire, or 8 Hours of a compactor rental. Each transaction has its own price and discount. |
| 5 | PurchaseOrders | Added `source_transaction_id` | Traces each order back to its raw row. `proj_id` stays nullable, because the data has no projects. |
| 6 | AI_ProcurementAlerts, AI_AuxiliaryRecommendations (Full Version) | `material_id` → `item_id`, `suggested_material_id` → `suggested_item_id` | They now point to Items. |

## Items in scope

materials.tsv mixes products, machines, labour, testing and construction work. Each item is classified in SQL by keywords in its name:

| Group | Items | Loaded as |
|---|---|---|
| Material | 334 | Items in 9 material categories (10 of them rentable) |
| Machine | 26 | Items in the Machines category (all rentable, with operator) |
| Construction work (subcontractor) | 37 | Not loaded: installation, excavation, demolition, transport, scaffolding erection |
| Labour | 35 | Not loaded: workers hired per day or hour |
| Testing | 24 | Not loaded: laboratory and inspection services |
| Unidentified | 2 | Not loaded: names with no description (`Products.`, `Rebar.`) |

Categories: Pipes & Drainage, Safety & Site Equipment, Concrete & Cement, Steel & Metal, Aggregates & Soil, Asphalt & Paving, Landscaping, Formwork & Timber, Others, and Machines.

**Rentable items** (`is_rentable = true`): all 26 machines (priced per Hour, Day or Trip) and 10 site-equipment items whose names say they are rented or temporary (e.g. "Construction Signs… Rental", "Construction Warning Lights… Depreciation", "Temporary toilets", "Temporary lighting equipment", "Movable chevaux de frise", "Flooded movable guardrail", steel sheet piles for temporary retaining). All other items are for sale.

## Account types

companies.tsv has no account-type column, so `Users.account_type` is derived from the business described in `description` (20 business types). A company is Rental or Supplier only when the description clearly says so; all others describe construction work.

| account_type | Descriptions | Companies |
|---|---|---|
| Rental | Construction equipment rental and service | 27 |
| Supplier | Supplier of bulk aggregates and sand · Supplier of high-quality construction materials · Provider of sustainable timber products · Landscape and hardscape materials | 98 |
| Contractor | The other 15, incl. temporary traffic and fencing solutions, and structural steel fabrication and erection | 375 |

119 company names suggest a different business than their description (e.g. "Crest Hardware" is described as historic restoration). Names are brand names, so the description decides. Every company placed valid orders, so every user also has a Contractors row (buyer role).

## Columns not used

| File | Column | Reason |
|---|---|---|
| materials | `PriceStdev` | Market statistic; no MVP feature uses it |
| materials | `NoSamples` | Price-survey metadata, not a property of the item |
| companies | `description` | Used during Transform to derive `account_type`; since v3 also stored as `Users.description` |
| companies | `comments` | Marketing free text; no MVP feature uses it |
| transactions | `total_price` | 2,535 values are wrong (quantity not applied); `total_value` is recomputed as quantity × unit_price × (1 − discount_rate/100) |
| transactions | `notes` | Redundant: its percentage always equals `discount_rate` |

Derived values are not stored per line, to stay in 3NF. `PurchaseOrders.total_value` is kept on purpose, because Project Flow's commission is calculated from it.

## Columns with no source data
- `Users.password`: generated as a placeholder hash during the ETL; the data has no logins.
- `Items.listed_by`: left NULL; the data doesn't say which supplier or rental partner lists each item.
- `PurchaseOrders.order_status`: set to `Delivered` for all loaded orders, because they are historical transactions.
- `Suppliers.iso_certification`, `Suppliers.verification_status`, `Contractors.role`: left NULL (or a default such as `Pending`).

## Rows filtered out
- Transactions whose `company_id` or `material_id` doesn't exist in companies.tsv or materials.tsv.
- Transactions dated 1950–1980, outside the real 2018–2025 range.
- Transactions for out-of-scope items (construction work, labour, testing, unidentified items).

## Unchanged
Contractors, Suppliers, EquipmentRentals, Projects, ProjectDocumentation, Notifications and the other Advanced tables. Projects, ProjectDocumentation and Notifications have no source data, so they load empty.

## Assumptions
- `company_id` in transactions is the buyer (Contractor).
- One transaction row becomes one PurchaseOrder with one OrderItems line.

## Future improvement
If several suppliers sell the same item, `listed_by` can be replaced by a many-to-many table (supplier, item, price).
Done in v3: the `Listings` table.
