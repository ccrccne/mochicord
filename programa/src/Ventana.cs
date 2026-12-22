using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using Path = System.IO.Path;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Imaging;
using System.Windows.Shapes;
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
            { "trabajando", new[] { "Llevando tus plugins… tarda unos segundos.", "Carrying your plugins… this takes a few seconds." } },
            { "minimizar", new[] { "Minimizar", "Minimize" } },
            { "cerrar", new[] { "Cerrar", "Close" } },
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
        bool ocupado, mueve;

        T Pieza<T>(string nombre) where T : class { return (T)W.FindName(nombre); }

        public Ventana()
        {
            var ensamblado = Assembly.GetExecutingAssembly();
            using (var s = ensamblado.GetManifestResourceStream("ventana.xaml")) W = (Window)XamlReader.Load(s);
            W.Icon = Imagen(ensamblado, "icono.png");
            Pieza<Image>("Icono").Source = Imagen(ensamblado, "slime.png");
            Pieza<Border>("Barra").MouseLeftButtonDown += delegate { W.DragMove(); };
            Pieza<Button>("Minimizar").Click += delegate { W.WindowState = WindowState.Minimized; };
            Pieza<Button>("Cerrar").Click += delegate { W.Close(); };
            Pieza<Button>("PlanetaNormal").Click += delegate { Abrir(Lado.Normal, true); };
            Pieza<Button>("PlanetaPhoenix").Click += delegate { Abrir(Lado.Phoenix, true); };
            Decorar();
            W.Activated += delegate { Flotar(true); };
            W.Deactivated += delegate { if (!ocupado) Flotar(false); };
            Pieza<Button>("AbrirNormal").Click += delegate { Abrir(Lado.Normal, true); };
            Pieza<Button>("AbrirPhoenix").Click += delegate { Abrir(Lado.Phoenix, true); };
            Pieza<Button>("SinMods").Click += delegate { Abrir(Discords.Elegido(), false); };
            Pieza<Button>("Idioma").Click += delegate { Textos.Es = !Textos.Es; Pintar(); };
            Pieza<Button>("Accesos").Click += delegate { Hacer(() => { Accesos.Crear(); return null; }, "accesos-listo", false); };
            Pieza<Button>("Quitar").Click += delegate
            {
                if (MessageBox.Show(W, Textos.De("quitar-pregunta"), "Mochicord", MessageBoxButton.YesNo, MessageBoxImage.Question, MessageBoxResult.No) == MessageBoxResult.Yes)
                    Hacer(() => { Discords.Quitar(); Accesos.Borrar(); return null; }, "quitado", false);
            };
            var reloj = new DispatcherTimer { Interval = TimeSpan.FromSeconds(3) };
            reloj.Tick += delegate { if (!ocupado && W.IsActive) Pintar(); };
            reloj.Start();
            Pintar();
        }

        void Abrir(Lado lado, bool conMochicord)
        {
            Hacer(() => { string aviso = Discords.Abrir(lado, conMochicord); ultimo = lado; return aviso; }, "listo");
        }

        static BitmapImage Imagen(Assembly ensamblado, string nombre)
        {
            using (var s = ensamblado.GetManifestResourceStream(nombre))
            {
                var imagen = new BitmapImage();
                imagen.BeginInit(); imagen.CacheOption = BitmapCacheOption.OnLoad; imagen.StreamSource = s; imagen.EndInit();
                return imagen;
            }
        }

        // --- Dibujo y movimiento ---

        Lado? ultimo;
        string lugar;
        static readonly bool Animar = SystemParameters.ClientAreaAnimation;

        static Shape Estrella(double x, double y, double r, string color)
        {
            string d = string.Format(CultureInfo.InvariantCulture, "M {0},{1} Q {2},{3} {4},{3} Q {2},{3} {0},{5} Q {2},{3} {6},{3} Q {2},{3} {0},{1} Z",
                x, y - r, x, y, x + r, y + r, x - r);
            return new System.Windows.Shapes.Path { Data = Geometry.Parse(d), Fill = Pincel(color) };
        }

        static Brush Pincel(string color) { return new SolidColorBrush((Color)ColorConverter.ConvertFromString(color)); }

        void Decorar()
        {
            var azar = new Random(7);
            var cielo = Pieza<Canvas>("Cielo");
            for (int i = 0; i < 90; i++)
            {
                double x = azar.NextDouble() * 860, y = azar.NextDouble() * 640, r = 0.6 + azar.NextDouble() * 1.1;
                var punto = new Ellipse { Width = r * 2, Height = r * 2, Fill = Pincel("#E9DDFF"), Opacity = 0.25 + azar.NextDouble() * 0.5 };
                Canvas.SetLeft(punto, x); Canvas.SetTop(punto, y);
                cielo.Children.Add(punto);
            }
            foreach (var p in new[] { new[] { 430.0, 300, 9 }, new[] { 402.0, 356, 5 }, new[] { 466.0, 246, 5 }, new[] { 52.0, 150, 6 }, new[] { 806.0, 132, 7 }, new[] { 38.0, 470, 5 }, new[] { 822.0, 500, 6 }, new[] { 432.0, 470, 5 } })
                cielo.Children.Add(Estrella(p[0], p[1], p[2], "#D9C6FF"));
            // Los plugins que carga el slime mientras viaja.
            var plugins = Pieza<Canvas>("Plugins");
            string[] colores = { "#FFC98F", "#9FB0FF", "#FF9DB5", "#CDB5FF", "#FFE3A8" };
            for (int i = 0; i < 10; i++)
            {
                double a = i * Math.PI / 5;
                plugins.Children.Add(Estrella(56 + Math.Cos(a) * 82, 56 + Math.Sin(a) * 74, i % 2 == 0 ? 9 : 6, colores[i % 5]));
            }
            plugins.RenderTransform = new RotateTransform(0, 56, 56);
        }

        static DoubleAnimation Hacia(double valor, double segundos)
        {
            return new DoubleAnimation(valor, TimeSpan.FromSeconds(Animar ? segundos : 0)) { EasingFunction = new SineEase { EasingMode = EasingMode.EaseInOut } };
        }

        static DoubleAnimation Siempre(double de, double a, double segundos, bool volver)
        {
            var animacion = new DoubleAnimation(de, a, TimeSpan.FromSeconds(segundos)) { RepeatBehavior = RepeatBehavior.Forever, AutoReverse = volver };
            if (volver) animacion.EasingFunction = new SineEase { EasingMode = EasingMode.EaseInOut };
            Timeline.SetDesiredFrameRate(animacion, 30);
            return animacion;
        }

        /// <summary>El slime se mueve solo con la ventana en uso, para no gastar procesador de fondo.</summary>
        void Flotar(bool si)
        {
            // Se aplasta y se estira como gelatina.
            var blando = Pieza<ScaleTransform>("SlimeBlando");
            blando.BeginAnimation(ScaleTransform.ScaleXProperty, si && Animar ? Siempre(0.97, 1.05, 0.9, true) : null);
            blando.BeginAnimation(ScaleTransform.ScaleYProperty, si && Animar ? Siempre(1.04, 0.93, 0.9, true) : null);
        }

        /// <summary>Un planeta, o "viaje": en medio del camino mientras Discord se cierra y se abre.</summary>
        void LlevarSlime(string destino)
        {
            if (lugar == destino) return;
            bool primera = lugar == null, viaje = destino == "viaje";
            lugar = destino;
            double tiempo = primera ? 0 : 0.9;
            var sitio = Pieza<TranslateTransform>("SlimeLugar");
            sitio.BeginAnimation(TranslateTransform.XProperty, Hacia(viaje ? 430 : destino == "Normal" ? 230 : 630, tiempo));
            sitio.BeginAnimation(TranslateTransform.YProperty, Hacia(viaje ? 176 : 206, tiempo));
            Pieza<RotateTransform>("SlimeGiro").BeginAnimation(RotateTransform.AngleProperty, Hacia(viaje ? 0 : destino == "Normal" ? -5 : 5, tiempo));
            Pieza<Canvas>("Plugins").BeginAnimation(UIElement.OpacityProperty, Hacia(viaje ? 1 : 0, viaje ? 0.5 : tiempo));
            Pieza<Canvas>("Plugins").RenderTransform.BeginAnimation(RotateTransform.AngleProperty, viaje && Animar ? Siempre(0, 360, 6, false) : null);
            Pieza<System.Windows.Shapes.Path>("Camino").BeginAnimation(Shape.StrokeDashOffsetProperty, viaje && Animar ? Siempre(0, -8.2, 1.2, false) : null);
        }

        /// <summary>Hace el trabajo sin congelar la ventana y muestra cómo salió.</summary>
        async void Hacer(Func<string> trabajo, string alTerminar, bool viaja = true)
        {
            if (ocupado) return;
            ocupado = true; mueve = viaja; mensaje = "trabajando"; detalle = null;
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
            Pieza<Button>("PlanetaNormal").ToolTip = Textos.De("texto-normal");
            Pieza<Button>("PlanetaPhoenix").ToolTip = Textos.De("texto-phoenix");
            foreach (string b in new[] { "Minimizar", "Cerrar" })
            {
                Pieza<Button>(b).ToolTip = Textos.De(b.ToLowerInvariant());
                System.Windows.Automation.AutomationProperties.SetName(Pieza<Button>(b), Textos.De(b.ToLowerInvariant()));
            }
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
                Pieza<Button>("Planeta" + lado).IsEnabled = boton.IsEnabled;
                Pieza<Button>("Planeta" + lado).Opacity = version == null ? 0.45 : 1;
            }
            LlevarSlime(ocupado && mueve ? "viaje" : (abierto ?? ultimo ?? Discords.Elegido()).ToString());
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
