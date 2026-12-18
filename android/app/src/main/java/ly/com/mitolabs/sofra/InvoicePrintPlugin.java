package ly.com.mitolabs.sofra;
import android.content.Context;
import android.print.PrintManager;
import android.print.PrintAttributes;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name="InvoicePrint")
public class InvoicePrintPlugin extends Plugin {
    @PluginMethod public void print(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            PrintManager manager=(PrintManager)getActivity().getSystemService(Context.PRINT_SERVICE);
            if (manager==null) {call.reject("Printing unavailable"); return;}
            String title="Mitolabs - Sofra";
            manager.print(title, getBridge().getWebView().createPrintDocumentAdapter(title),new PrintAttributes.Builder().build());
            call.resolve();
        });
    }
}
