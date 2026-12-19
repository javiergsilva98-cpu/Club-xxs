-- Sube a 'admin' las dos cuentas iniciales del club: la del presidente
-- real y la cuenta demo de acceso completo. Es seguro re-ejecutar este
-- archivo (por ejemplo, tras crear la cuenta demo en /login) porque el
-- update simplemente no afecta filas si el email aún no existe.

-- (Los emails reales se han quitado de aquí porque el repositorio es
-- público. Esta migración ya se aplicó; los roles se gestionan ahora
-- desde Cuentas de acceso.)
-- update public.profiles set role = 'admin' where email = '<email>';
