# Demo script: "One site, one machine, two contractors"

Live demo of Project Flow, about 7 minutes. Start from a fresh database (`docker compose down -v`, then
`docker compose up --build`) and open http://localhost:3000. Use two browser windows (or one normal and one private
window) so two people can be logged in at once.
The app needs no internet: Bootstrap, htmx and the fonts are served from `public/vendor`, and receipts are read on the server.

## Accounts

| Role | Username | Password |
|---|---|---|
| Contractor A (Professional plan) | `central_hardware_03028108` | `changeme-03028108` |
| Contractor B (Starter plan) | `premier_construction_19549147` | `changeme-19549147` |
| Material supplier | `superior_foundations_99_28001683` | `changeme-28001683` |
| Rental partner | `atlas_foundations_51794209` | `changeme-51794209` |
| Admin | `admin` | `admin1234` (do not change it before the demo) |
| Site engineer (works for Contractor A) | `kevin_chen_site` | `kevin1234` |

## The story

Contractor A is building an apartment block and needs materials and a motor grader. Contractor B needs the same
grader in the same week. The grader's owner has only one machine.

| Scene | Who | What to do | What to say |
|---|---|---|---|
| 1. Look around | Visitor | Open `/`: live numbers, who it is for, categories. Click **Sign up** and show the form (do not submit) | "Project Flow brings materials and equipment suppliers together with contractors." |
| 2. Compare and order | Contractor A | Open the **Sellers** tab (rating, Verified badge, search by company, city or product) and click one seller to see all their products. Click **Save to favorites** with a short note, then open **My favorite sellers** on the Sellers page (edit the note, remove a seller). Then Categories > pick a material > see every seller, cheapest first. Add it to the cart. Note the yellow "Don't forget" box. Open **Projects**, create a project. Add the Atlas Foundations **Motor grader** with start and end dates. Check out for the project | "Prices are compared in one place; the reminder suggests what is usually forgotten; the cart becomes one order per seller." |
| 3. Double booking | Contractor B | Open the same Motor grader, pick the same dates: the page says it is booked and from which day it is free. Try again with free dates and it works | "The fleet is one machine. The system checks every day, so two sites cannot get the same machine." |
| 4. Seller answers | Supplier, Rental partner | **Orders**: accept the line, set a delivery date, mark Dispatched / On site. Show the contacts that appear only after accepting | "Contacts stay hidden until the seller says yes." |
| 5. Stock | Supplier | **Stock**: change a price and a stock number in the table, see the marked rows, press Save. Mention CSV and the Stock API page for a seller's own system | "A supplier updates all prices in one table, or from their own software through an API key." |
| 6. Receipt scan | Contractor A | Project page > **Site team**: add the site engineer with a phone number, edit the job, remove someone. Then Documents: upload a receipt photo that shows an order number and a total, with OCR ticked. Show the found date and total, the automatic link to the order, then search for a word on the receipt | "The text is read on our own server, so it works without internet." |
| 7. Finish | Contractor A, Admin | Confirm Received, rate the seller (stars). Admin: **Orders & commission** shows the platform's commission | "The platform earns 2% on materials and 10% on rentals once the seller accepts." |
| 8. Forgot password (optional, 1 min) | Visitor, Admin | Login page > **Forgot password?**: type the username and email of a demo user. Admin > Manage > **Users**: the request is on top with its contact details; click **Reset password** and read out the temporary password. Log in as that user: the page asks for a new password first | "No email in this version, so the Admin plays that role: checks the person, then gives a temporary password that works for 24 hours." |
| 9. Two plans (1 min) | Contractor A, Contractor B | Contractor A (Professional): open a product with a reminder (for example rebar) and a seller page: reminders and the written ratings show. Contractor B (Starter): the same pages show a small **Professional** hint instead. On B, **My account > Plan** > **Upgrade to Professional** (no payment): the reminders and ratings appear. Switch back to Starter afterwards | "Our income is a 2% fee on materials, 10% on rentals, and a subscription: Starter is free, Professional is $50 a month for OCR, reminders and the supplier scorecard. Here the upgrade is a demonstration without payment." |
| 10. Site engineer (2 min) | Contractor A, Site engineer | Contractor A: project **Riverside Apartments** > Site team: Kevin Chen shows **Can log in**; click **Invite** next to Tom Baker and read out the code. Log out and open **Sign up > Site engineer with an invitation code?**: type the code (the page shows it is for Tom Baker), choose a username and password. Tom's dashboard lists the project; open it: team, orders without prices, upload a site photo. Back as Contractor A, the photo shows "by Tom Baker" and **Remove access** takes the project away again | "Site engineers get their own login without seeing prices or the cart. The office invites them with a one-time code, so nobody can join a company's project by themselves." |
| 11. BIM model (1 min) | Contractor A | Project **Riverside Apartments** > BIM models: upload `docs/samples/riverside-block-a.ifc` as Structure. The table shows 8 walls (76 m³), 3 slabs (720 m²), 12 columns, 10 beams, 6 footings, doors and windows. Mention that Revit files are kept for download, and that on the Starter plan (Contractor B) only the upload works | "The model tells us how much concrete and how many elements the building needs. This is the base for predicting what to order next." |

Tip for scene 6: a photo of a printed page with "Order No: <number>", "Date" and "Total" lines works well.
