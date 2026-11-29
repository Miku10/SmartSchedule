import UIKit

/// Server address editor, mirroring the Android settings screen.
final class SettingsViewController: UIViewController {

    private let field = UITextField()

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        title = "服务器设置"

        let label = UILabel()
        label.text = "服务器地址"
        label.font = .systemFont(ofSize: 13)
        label.textColor = .secondaryLabel

        field.borderStyle = .roundedRect
        field.keyboardType = .URL
        field.autocapitalizationType = .none
        field.autocorrectionType = .no
        field.text = AppConfig.serverString
        field.placeholder = AppConfig.defaultServer

        let hint = UILabel()
        hint.text = "修改后返回即可重新加载。支持 http:// 或 https://。"
        hint.font = .systemFont(ofSize: 12)
        hint.textColor = .secondaryLabel
        hint.numberOfLines = 0

        let save = UIButton(type: .system)
        save.setTitle("保存并重新加载", for: .normal)
        save.addTarget(self, action: #selector(saveTapped), for: .touchUpInside)

        let reset = UIButton(type: .system)
        reset.setTitle("恢复默认地址", for: .normal)
        reset.addTarget(self, action: #selector(resetTapped), for: .touchUpInside)

        let stack = UIStackView(arrangedSubviews: [label, field, hint, save, reset])
        stack.axis = .vertical
        stack.spacing = 14
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 24),
            stack.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 24),
            stack.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -24),
        ])
    }

    @objc private func saveTapped() {
        let value = field.text ?? ""
        if value.trimmingCharacters(in: .whitespaces).isEmpty {
            let alert = UIAlertController(title: nil, message: "请输入服务器地址", preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "好", style: .default))
            present(alert, animated: true)
            return
        }
        AppConfig.setServer(value)
        (navigationController?.viewControllers.first as? WebViewController)?.load()
        navigationController?.popToRootViewController(animated: true)
    }

    @objc private func resetTapped() {
        AppConfig.reset()
        field.text = AppConfig.serverString
    }
}
