var express = require('express');
var path = require('path');
var cookieParser = require('cookie-parser');
var logger = require('morgan');

var uploadRouter = require('./routes/upload');
var indexRouter = require('./routes/index');
var usersRouter = require('./routes/users');

const fileUpload = require('express-fileupload');
var app = express();
const eventsRouter = require('./routes/events');
const publicationsRouter = require('./routes/publications');
const notificationsRouter = require('./routes/notifications');
const messagesRouter = require('./routes/messages');
const aiRouter = require('./routes/ai');
const cors = require('cors');
app.use(cors());

app.use(logger('dev'));
app.use(express.json());
app.use(express.urlencoded({ extended: false }));
app.use(cookieParser());
app.use(express.static(path.join(__dirname, 'public')));

app.use(fileUpload({ createParentPath: true })); // crée ./tmp automatiquement s'il n'existe pas

app.use('/notifications', notificationsRouter);
app.use('/events', eventsRouter);
app.use('/ai', aiRouter); // POST /ai/event-assistant : assistant IA de création d'événement
app.use('/', publicationsRouter); // POST/GET /events/:id/publications, DELETE /publications/:id
app.use('/', messagesRouter);
app.use('/', indexRouter);
app.use('/users', usersRouter);
app.use('/api/upload', uploadRouter);

module.exports = app;
