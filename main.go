package main

import (
	"embed"
	"log"

	"github.com/wailsapp/wails/v3/pkg/application"
)

//go:embed all:frontend/dist
var assets embed.FS

func main() {
	serialService := NewSerialService()
	networkService := NewNetworkService()

	app := application.New(application.Options{
		Name:        "SerialKit",
		Description: "串口调试助手",
		Services: []application.Service{
			application.NewService(serialService),
			application.NewService(networkService),
		},
		Assets: application.AssetOptions{
			Handler: application.AssetFileServerFS(assets),
		},
		Mac: application.MacOptions{
			ApplicationShouldTerminateAfterLastWindowClosed: true,
		},
	})

	serialService.attach(app)
	networkService.attach(app)
	app.OnShutdown(func() {
		_ = serialService.ClosePort()
		_ = networkService.Close()
	})

	app.Window.NewWithOptions(application.WebviewWindowOptions{
		Title:            "串口调试助手 · SerialKit",
		Width:            1320,
		Height:           860,
		MinWidth:         1120,
		MinHeight:        720,
		BackgroundColour: application.NewRGB(245, 247, 251),
		URL:              "/",
	})

	if err := app.Run(); err != nil {
		log.Fatal(err)
	}
}
