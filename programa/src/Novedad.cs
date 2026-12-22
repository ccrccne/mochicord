// Mochicord. Copyright (C) 2026 ccrccne. SPDX-License-Identifier: GPL-3.0-or-later
using System;
using System.Collections.Generic;
using System.Net;
using System.Text;
using System.Web.Script.Serialization;

namespace Mochicord
{
    /// <summary>Mira en GitHub si salió una versión más nueva. No envía nada de la persona.</summary>
    static class Novedad
    {
        public const string Pagina = "https://github.com/ccrccne/mochicord/releases/latest";

        class Cliente : WebClient
        {
            protected override WebRequest GetWebRequest(Uri direccion)
            {
                var pedido = base.GetWebRequest(direccion);
                pedido.Timeout = 8000;
                return pedido;
            }
        }

        /// <summary>La versión nueva, o null si no hay o no se pudo consultar.</summary>
        public static string Buscar()
        {
            try
            {
                ServicePointManager.SecurityProtocol |= (SecurityProtocolType)3072; // TLS 1.2
                using (var web = new Cliente { Encoding = Encoding.UTF8 })
                {
                    web.Headers["User-Agent"] = "Mochicord";
                    return Leer(web.DownloadString("https://api.github.com/repos/ccrccne/mochicord/releases/latest"), Instalacion.Version);
                }
            }
            catch (Exception) { return null; }
        }

        public static string Leer(string respuesta, string actual)
        {
            var datos = new JavaScriptSerializer { MaxJsonLength = int.MaxValue }.DeserializeObject(respuesta) as Dictionary<string, object>;
            object etiqueta;
            Version nueva;
            if (datos == null || !datos.TryGetValue("tag_name", out etiqueta)) return null;
            string texto = (etiqueta as string ?? "").TrimStart('v');
            return Version.TryParse(texto, out nueva) && nueva > new Version(actual) ? texto : null;
        }
    }
}
