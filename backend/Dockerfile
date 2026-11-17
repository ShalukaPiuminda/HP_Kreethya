FROM php:8.2-fpm

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        git \
        libpng-dev \
        libzip-dev \
        unzip \
    && docker-php-ext-install bcmath gd pdo_mysql zip opcache \
    && rm -rf /var/lib/apt/lists/*

RUN { \
      echo "opcache.enable=1"; \
      echo "opcache.memory_consumption=256"; \
      echo "opcache.interned_strings_buffer=16"; \
      echo "opcache.max_accelerated_files=20000"; \
      echo "opcache.revalidate_freq=2"; \
      echo "realpath_cache_size=4096K"; \
    } > /usr/local/etc/php/conf.d/zz-opcache.ini \
    && { \
      echo "[www]"; \
      echo "pm.max_children = 20"; \
      echo "pm.start_servers = 4"; \
      echo "pm.min_spare_servers = 2"; \
      echo "pm.max_spare_servers = 6"; \
    } > /usr/local/etc/php-fpm.d/zz-pool.conf

COPY --from=composer:2 /usr/bin/composer /usr/bin/composer

WORKDIR /var/www/html

COPY composer.json composer.lock ./
RUN composer install --no-interaction --prefer-dist --no-progress --no-scripts

COPY . .
RUN composer dump-autoload --optimize \
    && chmod +x docker-entrypoint.sh \
    && chown -R www-data:www-data storage bootstrap/cache \
    && chmod -R ug+rwx storage bootstrap/cache

EXPOSE 9000

ENTRYPOINT ["sh", "./docker-entrypoint.sh"]
CMD ["php-fpm"]
