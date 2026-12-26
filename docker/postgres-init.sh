#!/usr/bin/env bash
# The PostgreSQL image runs this once, on an empty data directory. The password comes from the environment, so it is on
# no command line. No "set -u": the image sources a non-executable script into its own entrypoint shell.
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres <<'SQL'
\getenv app_password DB_PASSWORD
CREATE ROLE medi_wish_app LOGIN PASSWORD :'app_password';
CREATE DATABASE medi_wish OWNER medi_wish_app;
SQL
