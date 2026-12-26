# Meher Textile Traders: start here

Two folders:
- `meher-textile`: the website (customers) and the staff pages in `admin/`.
- `meher-textile-backend`: the API, database migrations and tests.

Read in this order: `docs/PROJECT_GUIDE.md` (how it works) > `docs/GAPS.md` (what is missing) > `docs/DEPLOYMENT.md` > `docs/TESTING.md`.
Each phase added a section at the bottom of `meher-textile-backend/README.md`, and `meher-textile-backend/SECURITY.md` maps your security list to the code.

Shop owner? Read `docs/OWNER_MANUAL.md` for the daily routine. Something not working? Run `npm run doctor` in the backend folder.

Quick local start: in `meher-textile-backend` run `npm install`, copy `.env.example` to `.env`, fill the database and secrets, then `npm run migrate`, `npm run seed:demo`, `npm run create:super-admin`, `npm start`. In `meher-textile/js/config.js` set `apiBase` to the API address (default `null` = demo mode without a server).
