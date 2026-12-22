using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;

namespace Mochicord
{
    static class Textos
    {
        public static bool Es = CultureInfo.CurrentUICulture.TwoLetterISOLanguageName == "es";

        static readonly Dictionary<string, string[]> Todos = new Dictionary<string, string[]>
        {
            { "lema", new[] { "Tus plugins, en el Discord que quieras.", "Your plugins, in the Discord you want." } },
            { "idioma", new[] { "English", "Español" } },
            { "normal", new[] { "Discord normal", "Regular Discord" } },
            { "version", new[] { "Versión {0}", "Version {0}" } },
            { "abierto", new[] { " · abierto ahora", " · open now" } },
            { "no-instalado", new[] { "No está instalado", "Not installed" } },
            { "texto-normal", new[] { "El Discord de siempre, con todos los plugins de Mochicord.", "The Discord you know, with every Mochicord plugin." } },
            { "texto-phoenix", new[] { "El Discord nuevo, con los plugins que ya funcionan en él.", "The new Discord, with the plugins that already work in it." } },
            { "abrir", new[] { "Abrir", "Open" } },
            { "cambiar", new[] { "Cambiar a este", "Switch to this one" } },
            { "reiniciar", new[] { "Reiniciar con Mochicord", "Restart with Mochicord" } },
            { "info", new[] { "Al cambiar, Discord se cierra y se abre el otro. Tus plugins y sus ajustes pasan solos.", "When you switch, Discord closes and the other one opens. Your plugins and their settings move by themselves." } },
            { "trabajando", new[] { "Preparando Discord… tarda unos segundos.", "Getting Discord ready… this takes a few seconds." } },
            { "listo", new[] { "¡Listo! Discord se está abriendo.", "Done! Discord is opening." } },
            { "sin-copiar", new[] { "Discord se está abriendo, pero no pude copiar los plugins de un lado al otro. Los de cada Discord siguen como estaban.", "Discord is opening, but the plugins could not be copied across. Each Discord keeps the ones it had." } },
            { "sin-phoenix", new[] { "No encontré Phoenix. Actívalo desde los ajustes de Discord y vuelve a intentarlo.", "Phoenix was not found. Turn it on in Discord's settings and try again." } },
            { "sin-normal", new[] { "No encontré el Discord normal. Vuelve a él desde los ajustes de Phoenix, o instálalo desde discord.com.", "Regular Discord was not found. Switch back from Phoenix's settings, or install it from discord.com." } },
            { "no-cierra", new[] { "Discord no se cerró. Ciérralo desde el ícono junto al reloj y vuelve a intentarlo.", "Discord did not close. Quit it from the icon next to the clock and try again." } },
            { "no-abre", new[] { "Discord no se abrió con Mochicord. Prueba \"Abrir sin Mochicord\".", "Discord did not open with Mochicord. Try \"Open without Mochicord\"." } },
            { "falta-original", new[] { "Falta un archivo original de Discord, así que no quité nada. Reinstala Discord desde discord.com.", "An original Discord file is missing, so nothing was removed. Reinstall Discord from discord.com." } },
            { "error", new[] { "Algo falló: {0}", "Something went wrong: {0}" } },
            { "accesos", new[] { "Crear acceso directo", "Create shortcut" } },
            { "accesos-listo", new[] { "Mochicord ya está en tu escritorio y en el menú Inicio.", "Mochicord is now on your desktop and in the Start menu." } },
            { "sin-mods", new[] { "Abrir sin Mochicord", "Open without Mochicord" } },
            { "quitar", new[] { "Quitar Mochicord", "Remove Mochicord" } },
            { "quitar-pregunta", new[] { "Discord se cerrará y quedará como estaba antes de Mochicord. Los ajustes de tus plugins se guardan por si vuelves.\n\n¿Quitar Mochicord?", "Discord will close and go back to how it was before Mochicord. Your plugin settings are kept in case you come back.\n\nRemove Mochicord?" } },
            { "quitado", new[] { "Mochicord ya no está en Discord.", "Mochicord is no longer in Discord." } },
        };

        public static string De(string clave) { return Todos[clave][Es ? 0 : 1]; }
        public static bool Existe(string clave) { return Todos.ContainsKey(clave); }
    }

    class Ventana
    {
        public readonly Window W;
        string mensaje = "info", detalle;
        bool ocupado;

        T Pieza<T>(string nombre) where T : class { return (T)W.FindName(nombre); }

        public Ventana()
        {
            var ensamblado = Assembly.GetExecutingAssembly();
            using (var s = ensamblado.GetManifestResourceStream("ventana.xaml")) W = (Window)XamlReader.Load(s);
            using (var s = ensamblado.GetManifestResourceStream("icono.png"))
            {
                var imagen = new BitmapImage();
                imagen.BeginInit(); imagen.CacheOption = BitmapCacheOption.OnLoad; imagen.StreamSource = s; imagen.EndInit();
                Pieza<Image>("Icono").Source = imagen;
                W.Icon = imagen;
            }
            Pieza<Button>("AbrirNormal").Click += delegate { Abrir(Lado.Normal, true); };
            Pieza<Button>("AbrirPhoenix").Click += delegate { Abrir(Lado.Phoenix, true); };
            Pieza<Button>("SinMods").Click += delegate { Abrir(Discords.Elegido(), false); };
            Pieza<Button>("Idioma").Click += delegate { Textos.Es = !Textos.Es; Pintar(); };
            Pieza<Button>("Accesos").Click += delegate { Hacer(() => { Accesos.Crear(); return "accesos-listo"; }, "accesos-listo"); };
            Pieza<Button>("Quitar").Click += delegate
            {
                if (MessageBox.Show(W, Textos.De("quitar-pregunta"), "Mochicord", MessageBoxButton.YesNo, MessageBoxImage.Question, MessageBoxResult.No) == MessageBoxResult.Yes)
                    Hacer(() => { Discords.Quitar(); Accesos.Borrar(); return null; }, "quitado");
            };
            var reloj = new DispatcherTimer { Interval = TimeSpan.FromSeconds(3) };
            reloj.Tick += delegate { if (!ocupado && W.IsActive) Pintar(); };
            reloj.Start();
            Pintar();
        }

        void Abrir(Lado lado, bool conMochicord) { Hacer(() => Discords.Abrir(lado, conMochicord), "listo"); }

        /// <summary>Hace el trabajo sin congelar la ventana y muestra cómo salió.</summary>
        async void Hacer(Func<string> trabajo, string alTerminar)
        {
            if (ocupado) return;
            ocupado = true; mensaje = "trabajando"; detalle = null;
            Pintar();
            try
            {
                var tarea = new TaskCompletionSource<string>();
                var hilo = new Thread(() => { try { tarea.SetResult(trabajo()); } catch (Exception e) { tarea.SetException(e); } });
                hilo.SetApartmentState(ApartmentState.STA); // los accesos directos lo necesitan
                hilo.IsBackground = false; // si se cierra la ventana, lo empezado termina bien
                hilo.Start();
                mensaje = await tarea.Task ?? alTerminar;
            }
            catch (Aviso e) { mensaje = e.Message; }
            catch (Exception e) { mensaje = "error"; detalle = e.Message; }
            ocupado = false;
            Pintar();
        }

        void Pintar()
        {
            Pieza<TextBlock>("Lema").Text = Textos.De("lema");
            Pieza<Button>("Idioma").Content = Textos.De("idioma");
            Pieza<TextBlock>("TituloNormal").Text = Textos.De("normal");
            Pieza<TextBlock>("TextoNormal").Text = Textos.De("texto-normal");
            Pieza<TextBlock>("TextoPhoenix").Text = Textos.De("texto-phoenix");
            foreach (string b in new[] { "Accesos", "SinMods", "Quitar" }) Pieza<Button>(b).IsEnabled = !ocupado;
            Pieza<Button>("Accesos").Content = Textos.De("accesos");
            Pieza<Button>("SinMods").Content = Textos.De("sin-mods");
            Pieza<Button>("Quitar").Content = Textos.De("quitar");
            Pieza<TextBlock>("Estado").Text = string.Format(Textos.De(mensaje), detalle);

            Lado? abierto = Discords.Abierto();
            foreach (Lado lado in new[] { Lado.Normal, Lado.Phoenix })
            {
                string version = Discords.VersionDe(lado);
                Pieza<TextBlock>("Version" + lado).Text = version == null ? Textos.De("no-instalado") : string.Format(Textos.De("version"), version) + (abierto == lado ? Textos.De("abierto") : "");
                var boton = Pieza<Button>("Abrir" + lado);
                boton.Content = Textos.De(abierto == null ? "abrir" : abierto == lado ? "reiniciar" : "cambiar");
                boton.IsEnabled = !ocupado && version != null;
                Pieza<Border>("Tarjeta" + lado).BorderBrush = new SolidColorBrush((Color)ColorConverter.ConvertFromString(abierto == lado ? "#F2B63C" : "#C5E4F5"));
            }
        }
    }

    static class Accesos
    {
        static string[] Rutas_()
        {
            return new[]
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "Mochicord.lnk"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "Mochicord.lnk")
            };
        }

        /// <summary>Guarda una copia del programa en su carpeta, para que el acceso siga sirviendo si se borra la descarga.</summary>
        public static void Crear()
        {
            string aqui = Assembly.GetExecutingAssembly().Location;
            string copia = Path.Combine(Rutas.Datos, "Mochicord.exe");
            Directory.CreateDirectory(Rutas.Datos);
            if (!string.Equals(aqui, copia, StringComparison.OrdinalIgnoreCase)) File.Copy(aqui, copia, true);
            dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
            foreach (string ruta in Rutas_())
            {
                dynamic acceso = shell.CreateShortcut(ruta);
                acceso.TargetPath = copia;
                acceso.WorkingDirectory = Rutas.Datos;
                acceso.Save();
            }
        }

        public static void Borrar()
        {
            foreach (string ruta in Rutas_()) if (File.Exists(ruta)) File.Delete(ruta);
        }
    }

    static class Programa
    {
        [STAThread]
        static void Main()
        {
            bool primero;
            using (new Mutex(true, "Mochicord-programa", out primero))
            {
                if (!primero) return;
                new Application().Run(new Ventana().W);
            }
        }
    }
}
