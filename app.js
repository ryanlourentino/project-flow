const path = require('path');
const express = require('express');
const cookieParser = require('cookie-parser');
const { engine } = require('express-handlebars');
const config = require('./config');
const { loadUser, forceNewPassword, requireLogin, requireRole } = require('./middleware/auth');
const { loadAdminCounts } = require('./middleware/admin');

const app = express();

// View engine: views/layouts/main.hbs wraps every page, views/partials/ holds reusable pieces.
// Money on every page: {{money price}} shows "$1,234.50". The currency is set once, here.
const CURRENCY = 'USD';
const moneyFormat = new Intl.NumberFormat('en-US', { style: 'currency', currency: CURRENCY });
const dateFormat = new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
const helpers = {
  money: (value) => (value === null || value === undefined || value === '' ? '-' : moneyFormat.format(Number(value))),
  currency: () => CURRENCY, // {{currency}} shows "USD", e.g. in form labels
  // {{plural count "day" "days"}} shows "1 day" or "3 days".
  plural: (count, one, many) => `${count} ${Number(count) === 1 ? one : many}`,
  date: (value) => (value ? dateFormat.format(new Date(value)) : '-'), // "Nov 23, 2026"
  // {{accountType user.account_type}} shows "Site engineer" instead of the database value "SiteEngineer".
  accountType: (type) => (type === 'SiteEngineer' ? 'Site engineer' : type),
  // {{qty 12.3456}} shows "12.35" (a BIM quantity, at most 2 decimals); nothing -> "-".
  qty: (value) => (value === null || value === undefined ? '-'
    : Number(value).toLocaleString('en-US', { maximumFractionDigits: 2 })),
  // {{stars 4.3}} shows "★★★★☆" (rounded to whole stars), for ratings.
  stars: (value) => {
    const full = Math.min(5, Math.max(0, Math.round(Number(value) || 0)));
    return '★'.repeat(full) + '☆'.repeat(5 - full);
  },
};
app.engine('hbs', engine({ extname: '.hbs', defaultLayout: 'main', helpers }));
app.set('view engine', 'hbs');
app.set('views', path.join(__dirname, 'views'));

// Middleware (order matters)
app.use(express.urlencoded({ extended: true })); // parse form bodies
app.use(cookieParser(config.cookieSecret));      // signed cookies
app.use(express.static(path.join(__dirname, 'public')));
app.use(loadUser); // who is logged in? (req.user and res.locals.user)
app.use(forceNewPassword); // a temporary password (from the Admin) must be replaced first

// Which menu tab is active (views/partials/menu.hbs underlines it).
app.use((req, res, next) => {
  res.locals.nav = {
    dashboard: req.path.startsWith('/dashboard') || req.path.startsWith('/site'),
    manage: req.path.startsWith('/categories/manage') || req.path.startsWith('/admin'),
    categories: (req.path.startsWith('/categories') && !req.path.startsWith('/categories/manage')) || req.path.startsWith('/items'),
    sellers: req.path.startsWith('/sellers') || req.path.startsWith('/favorites'),
    products: req.path.startsWith('/listings'),
    cart: req.path.startsWith('/cart'),
    projects: req.path.startsWith('/projects'),
    orders: req.path.startsWith('/orders'),
    sales: req.path.startsWith('/sales'),
    stock: req.path.startsWith('/stock') || req.path.startsWith('/api-access'),
    account: req.path.startsWith('/account'),
  };
  // The tabs inside Manage (views/partials/admin-tabs.hbs).
  res.locals.adminTab = {
    categories: req.path.startsWith('/categories/manage'),
    suppliers: req.path.startsWith('/admin/suppliers'),
    listings: req.path.startsWith('/admin/listings'),
    products: req.path.startsWith('/admin/products'),
    orders: req.path.startsWith('/admin/orders'),
    users: req.path.startsWith('/admin/users'),
  };
  next();
});

// Routers: one file per feature in routes/. Register new ones here.
app.use('/', require('./routes/home'));                 // / (public homepage)
app.use('/', require('./routes/auth'));                 // /login, /logout
app.use('/register/site-engineer', require('./routes/site-register')); // sign up with an invitation code (public)
app.use('/register', require('./routes/register'));   // sign up (public)
app.use('/forgot-password', require('./routes/forgot')); // ask the Admin for help with a forgotten password (public)
app.use('/dashboard', require('./routes/dashboard'));
app.use('/account', requireLogin, require('./routes/account')); // My account: details and password
app.use('/categories/manage', loadAdminCounts); // before the categories router, which answers the request
app.use('/categories', requireLogin, require('./routes/categories'));
app.use('/listings', requireRole('Supplier', 'Rental'), require('./routes/listings'));
app.use('/items', requireLogin, require('./routes/items'));
app.use('/sellers', requireLogin, require('./routes/sellers'));
app.use('/favorites', requireRole('Contractor'), require('./routes/favorites')); // a Contractor's favorite sellers
app.use('/cart', requireRole('Contractor'), require('./routes/cart'));
app.use('/projects/:projectId(\\d+)/bim', requireRole('Contractor'), require('./routes/bim')); // a project's BIM models
app.use('/projects/:projectId(\\d+)/team', requireRole('Contractor'), require('./routes/project-team')); // a project's site team
app.use('/projects', requireRole('Contractor'), require('./routes/projects'));
app.use('/orders', requireRole('Contractor'), require('./routes/orders'));
app.use('/site', requireRole('SiteEngineer'), require('./routes/site')); // a site engineer's projects
app.use('/sales', requireRole('Supplier', 'Rental'), require('./routes/sales'));
app.use('/stock', requireRole('Supplier', 'Rental'), require('./routes/stock')); // quick table to change stock and prices
app.use('/api-access', requireRole('Supplier', 'Rental'), require('./routes/api-access')); // the seller's key page
app.use('/api/v1', require('./routes/api'));          // the stock API itself (JSON, key instead of login)
// Admin tools (the Manage tab). loadAdminCounts: the numbers on the tabs
// (/categories/manage gets them in the line above the categories router).
app.use('/admin', requireRole('Admin'), loadAdminCounts);
app.use('/admin/suppliers', require('./routes/admin-suppliers'));
app.use('/admin/listings', require('./routes/admin-listings'));
app.use('/admin/products', require('./routes/admin-products'));
app.use('/admin/orders', require('./routes/admin-orders'));
app.use('/admin/users', require('./routes/admin-users'));

// Nothing above answered: page not found.
app.use((req, res) => {
  // HTMX only swaps a normal answer into the page, so it gets a short message with status 200 (as everywhere else).
  if (req.get('HX-Request')) {
    return res.send('<div class="alert alert-danger" role="alert">That page or item was not found. Please reload the page.</div>');
  }
  res.status(404).render('error', {
    title: 'Page not found', code: 404, heading: 'Page not found',
    text: 'The page you are looking for does not exist or was moved.',
  });
});

// Something went wrong (a route called next(err), or a request could not be read): a friendly page, details in the log.
app.use((err, req, res, next) => {
  console.error('Error on', req.method, req.originalUrl, '-', err);
  if (res.headersSent) return next(err);
  const status = err.status >= 400 && err.status < 500 ? err.status : 500;
  if (req.get('HX-Request')) {
    return res.send('<div class="alert alert-danger" role="alert">Something went wrong. Please reload the page.</div>');
  }
  res.status(status).render('error', status < 500
    ? { title: 'Bad request', code: status, heading: 'We could not read that request',
        text: 'The address or the form data was not valid. Please go back and try again.' }
    : { title: 'Something went wrong', code: 500, heading: 'Something went wrong',
        text: 'Sorry, this was our mistake. Please try again in a moment.' });
});

app.listen(3000, () => {
  console.log('Project Flow listening on port 3000');
});
