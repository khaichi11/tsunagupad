/* Jetson yang ditancapkan lewat USB-C: lihat src/jetson.c.
 * SPDX-License-Identifier: MIT
 */
#pragma once

#include "tsunagupad.h"

typedef struct _Jetson Jetson;

Jetson *jetson_new(gboolean jendela);
void jetson_jendela(Jetson *j);         /* tampilkan lagi jendela yang ditutup pengguna */
void jetson_free(Jetson *j);
